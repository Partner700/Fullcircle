import { useAppBackLayer } from '../hooks/useAppBackLayer';
import { CHAT_READ_EVENT, OPEN_MESSAGE_CONTEXT_EVENT, getOpenMessageContext, getMessageNotificationContext, messageNotificationMatchesContext, isInboxNotification, dismissDeviceNotification, type ChatReadDetail } from '../lib/messageOpenState';
import { ArenaLiveActions } from './ArenaLiveActions';
import { seasonalIconPath } from '../lib/christmasBranding';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Loader2, MessageCircle, PhoneCall } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchUserNotifications, markAllNotificationsRead, markNotificationRead } from '../lib/queries';
import { supabase } from '../lib/supabase';
import { playNotificationSound } from '../lib/soundscape';
import { DoveMark } from './Dove';
import type { UserNotification } from '../lib/types';
import { scriptureTargetFromMetadata, scriptureTargetUrl, storeScriptureTarget } from '../lib/scriptureNavigation';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';
import { publicAsset } from '../lib/publicAsset';
import { isDoveArrival, isTentActionRequest, isTentMessageAccepted, OPEN_TENT_REQUEST_EVENT } from '../lib/notificationArrival';
import { openAudioCall } from '../lib/audioCalls';
import { safeStorageGet } from '../lib/safeStorage';

const DEVICE_NOTIFICATIONS_KEY = 'full-circle-browser-notifications-enabled';

type Props = { onNavigate?: (actionKey: string, metadata?: Record<string, unknown>) => void; onChatUnreadChange?: (count:number)=>void };

function notificationTone(notification: UserNotification) {
  const status = String(notification.metadata?.status || '').toLowerCase();
  if (notification.notification_type === 'payment' && ['rejected', 'failed', 'cancelled'].includes(status)) return 'warning';
  if (['payment', 'purchase', 'relic', 'economy', 'award', 'resource_grant', 'arena_scheduled_result'].includes(notification.notification_type)) return 'success';
  return 'info';
}

function notificationSymbol(type: string) {
  const key = String(type || '').toLowerCase();
  if (key === 'audio_call') return publicAsset('notification-symbols/call.svg');
  if (['message', 'direct_message', 'message_mention', 'tent_join_request'].includes(key)) return publicAsset('notification-symbols/message.svg');
  if (key === 'award') return publicAsset('notification-symbols/award.svg');
  if (key === 'arena' || key.startsWith('arena_')) return publicAsset('notification-symbols/arena.svg');
  if (key === 'streak') return publicAsset('notification-symbols/streak.svg');
  if (['relic', 'reward', 'treasure', 'resource_grant'].includes(key)) return publicAsset('notification-symbols/relic.svg');
  if (['payment', 'purchase', 'economy'].includes(key)) return publicAsset('notification-symbols/payment.svg');
  if (['challenge', 'dove_question', 'mine', 'quiz', 'quiz_release', 'weekly_quiz_reminder'].includes(key)) return publicAsset('notification-symbols/challenge.svg');
  return publicAsset('notification-symbols/reading.svg');
}

function isProtectedMessageNotification(notification: UserNotification) {
  return ['message', 'direct_message', 'message_mention'].includes(
    String(notification.notification_type || '').toLowerCase(),
  );
}

function audioCallId(notification: UserNotification) {
  if (String(notification.notification_type || '').toLowerCase() !== 'audio_call') return null;
  return typeof notification.metadata?.call_id === 'string' ? notification.metadata.call_id : null;
}

async function showDeviceNotification(notification: UserNotification) {
  if (audioCallId(notification)) return;
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (safeStorageGet('local', DEVICE_NOTIFICATIONS_KEY) !== 'true') return;
  const isScriptureAlarm = String(notification.notification_type || '').toLowerCase() === 'scripture_alarm';
  const options = {
    body: notification.body || 'You have a new update.',
    icon: publicAsset(seasonalIconPath('icons/icon-192.png')),
    badge: publicAsset(seasonalIconPath('icons/icon-96.png')),
    image: notificationSymbol(notification.notification_type),
    tag: isScriptureAlarm ? 'full-circle-scripture-alarm' : `full-circle-${notification.id}`,
    data: { url: scriptureTargetUrl(notification.action_key, notification.metadata) },
      ...(notification.notification_type === 'arena_live' && typeof notification.metadata?.room_id === 'string' ? { actions: [{action:'witness',title:'Witness'}, {action:'challenge',title:'Challenge'}] } : {}),
  };
  try {
    const registration = await navigator.serviceWorker?.ready;
    if (registration) await registration.showNotification(notification.title || 'Full Circle', options);
    else new Notification(notification.title || 'Full Circle', options);
  } catch {
    // The in-app centre remains available when a browser blocks a toast.
  }
}

/** A role-neutral, resilient notification bell backed by public.user_notifications. */
export function NotificationCenter({ onNavigate,onChatUnreadChange }: Props) {
  const { profile,role } = useAuth();
  const resident=role==='cadet'||role==='sentry';
  const { requireSubscription } = useSubscriptionAccess();
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [openMessageContext, setOpenMessageContextState] = useState(getOpenMessageContext);
  const confirmedReads = useRef(new Map<string, string>());
  useEffect(() => {
    const sync = () => setOpenMessageContextState(getOpenMessageContext());
    window.addEventListener(OPEN_MESSAGE_CONTEXT_EVENT, sync);
    return () => window.removeEventListener(OPEN_MESSAGE_CONTEXT_EVENT, sync);
  }, []);
  const [open, setOpen] = useState(false);
  useAppBackLayer(open, () => setOpen(false), 50);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<UserNotification | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const userId = profile?.id;
  const loadFlight = useRef<{ userId: string; pending: boolean } | null>(null);
  const activeUser = useRef(userId);
  activeUser.current = userId;

  const load = useCallback(async () => {
    if (!userId) { setNotifications([]); setLoading(false); return; }
    if (loadFlight.current?.userId === userId) {
      loadFlight.current.pending = true;
      return;
    }
    const flight = { userId, pending: false };
    loadFlight.current = flight;
    try {
      do {
        flight.pending = false;
        const rows = await fetchUserNotifications(userId, 30);
        if (activeUser.current !== userId) return;
        setNotifications(rows.map(n => confirmedReads.current.has(n.id) ? {...n, read_at: n.read_at || confirmedReads.current.get(n.id)!} : n));
      } while (flight.pending && loadFlight.current === flight);
    } catch { /* keep the last successful list */ }
    finally {
      if (loadFlight.current === flight) loadFlight.current = null;
      if (activeUser.current === userId) setLoading(false);
    }
  }, [userId]);

  useEffect(() => { confirmedReads.current.clear(); void load(); }, [load]);
  useEffect(() => {
    const read = (event: Event) => {
      const detail = (event as CustomEvent<ChatReadDetail>).detail;
      if (!userId || (detail.userId && detail.userId !== userId)) return;
      const matches = (n: UserNotification) => n.id === detail.notificationId || (!!detail.context && messageNotificationMatchesContext(n, detail.context) && n.created_at <= detail.readAt);
      if (detail.notificationId) confirmedReads.current.set(detail.notificationId, detail.readAt);
      notifications.filter(matches).forEach(n => { confirmedReads.current.set(n.id, detail.readAt); dismissDeviceNotification(n.id); });
      setNotifications(items => items.map(n => matches(n) ? {...n, read_at: detail.readAt} : n));
      setToast(current => current && matches(current) ? null : current);
      void load();
    };
    window.addEventListener(CHAT_READ_EVENT, read);
    return () => window.removeEventListener(CHAT_READ_EVENT, read);
  }, [userId, notifications, load]);

  useEffect(() => {
    if (!userId) return;
    let lastRefresh = 0;
    const refreshWhenVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRefresh < 5000) return;
      lastRefresh = Date.now();
      void load();
    };
    const interval = window.setInterval(refreshWhenVisible, 120_000);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refreshWhenVisible); document.removeEventListener('visibilitychange', refreshWhenVisible); };
  }, [load, userId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.notification_type==='arena_live'?20000:6500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(`notification_center_${userId}`).on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'user_notifications', filter: `recipient_id=eq.${userId}` },
      (payload) => {
        if (activeUser.current !== userId) return;
        if (payload.eventType === 'INSERT') {
          const notification = payload.new as UserNotification;
          if (messageNotificationMatchesContext(notification)) {
            void markNotificationRead(notification.id).catch(() => undefined);
          } else if (!audioCallId(notification)) {
            if (!isDoveArrival(notification)) setToast(notification);
            void showDeviceNotification(notification);
            void playNotificationSound(notification.notification_type, String(notification.metadata?.status || ''));
          }
        }
        void load();
      },
    ).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load, userId]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('mousedown', closeOnOutsideClick); document.removeEventListener('keydown', closeOnEscape); };
  }, [open]);

  const markRead = async (notification: UserNotification, navigate = false) => {
    if(resident&&navigate&&notification.notification_type==='tent_message_request'){onNavigate?.('chats',{inbox_tab:'Requests'});setOpen(false);setToast(null);return;}
    if (resident && navigate && notification.notification_type.startsWith('scripture_insight_')) {
      if (requireSubscription()) {
        const metadata = {...notification.metadata, notification_id: notification.id};
        const target = scriptureTargetFromMetadata(metadata);
        if (target?.insightId || target?.commentId) { storeScriptureTarget(target); onNavigate?.('narrative', metadata); }
        else onNavigate?.('chats', {inbox_tab:'Replies'});
      }
      setOpen(false); setToast(null); return;
    }
    if(navigate&&(isTentActionRequest(notification)||isTentMessageAccepted(notification))){
      window.dispatchEvent(new CustomEvent(OPEN_TENT_REQUEST_EVENT,{detail:notification}));
      setOpen(false);setToast(null);return;
    }
    if (navigate && isProtectedMessageNotification(notification) && !requireSubscription()) {
      setOpen(false);
      setToast(null);
      return;
    }
    if (!notification.read_at) {
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, read_at: new Date().toISOString() } : item));
      await markNotificationRead(notification.id).catch(() => void load());
    }
    const callId = audioCallId(notification);
    if (navigate && callId) {
      openAudioCall(callId);
      setOpen(false);
      setToast(null);
      return;
    }
    if (navigate && notification.action_key && onNavigate) {
      storeScriptureTarget(scriptureTargetFromMetadata(notification.metadata));
      const type=notification.notification_type;
      const context = getMessageNotificationContext(notification);
      if (resident && context && context.kind !== 'tent_group') onNavigate('chats', { sender_id: context.senderId, ...(context.kind === 'tent_direct' ? {tent_id: context.tentId} : {}) });
      else if (resident && context?.kind === 'tent_group') onNavigate('tent', notification.metadata);
      else if(resident&&(type==='direct_message'||type==='tent_message_request_result')) onNavigate('chats',{...notification.metadata});
      else if(resident&&type.startsWith('scripture_insight_'))onNavigate('chats',{inbox_tab:'Replies'});
      else onNavigate(notification.action_key, notification.metadata);
      setOpen(false);
    }
  };

  const markAllRead = async () => {
    if (!profile || !notifications.some((notification) => !notification.read_at)) return;
    setNotifications((current) => current.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() })));
    await markAllNotificationsRead(profile.id).catch(() => void load());
  };

  const visibleNotifications = notifications.filter(n => !(isInboxNotification(n) && (n.read_at || messageNotificationMatchesContext(n, openMessageContext))));
  const unreadCount = visibleNotifications.filter((notification) => !notification.read_at).length;
  const unreadChats = visibleNotifications.filter(n => !n.read_at && isInboxNotification(n)).length;
  useEffect(() => { onChatUnreadChange?.(unreadChats); }, [unreadChats, onChatUnreadChange]);
  return (
    <div className="relative z-[70]" ref={rootRef}>
      {resident && toast?.notification_type==='arena_live' && <div role="status" className="fixed bottom-24 left-1/2 z-[160] w-[min(92vw,25rem)] -translate-x-1/2 rounded-2xl border border-border-bright bg-surface p-4 shadow-2xl"><div className="flex justify-between gap-2"><strong className="text-sm text-ink">{toast.title}</strong><button type="button" aria-label="Dismiss Arena alert" onClick={()=>setToast(null)}>×</button></div><p className="text-xs text-stone">{toast.body}</p><ArenaLiveActions metadata={toast.metadata} onRespond={()=>{void markRead(toast);setToast(null);}}/></div>}
      {toast && (!resident || toast.notification_type!=='arena_live') && (
        <button type="button" onClick={() => void markRead(toast, true)} className="fixed bottom-5 left-1/2 z-[160] flex w-[min(92vw,25rem)] -translate-x-1/2 items-center gap-3 rounded-2xl border border-border-bright bg-surface/95 px-3.5 py-3 text-left shadow-2xl backdrop-blur-md animate-slide-up">
          <DoveMark size={28} className="shrink-0" />
          <span className="min-w-0 flex-1"><strong className="block truncate text-xs font-bold text-ink">{toast.title}</strong><span className="mt-0.5 block truncate text-[11px] text-stone">{toast.body}</span></span>
          <img src={notificationSymbol(toast.notification_type)} alt="" className="h-7 w-7 shrink-0 rounded-full border border-border bg-surface-2 p-1.5" />
        </button>
      )}
      <button type="button" onClick={() => setOpen((shown) => !shown)} className="relative flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface-2 transition-colors hover:border-border-bright" aria-label={unreadCount ? `${unreadCount} unread notifications` : 'Notifications'} aria-expanded={open}>
        <Bell size={16} className="text-ink" />
        {unreadCount > 0 && <span className="notification-badge-ring absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 bg-coral px-1 text-[10px] font-bold text-white">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>
      {open && <><button type="button" aria-label="Close notifications" onClick={() => setOpen(false)} className="fixed inset-0 z-[80] cursor-default bg-ink/45" /><div className="fixed right-3 top-[4.5rem] z-[100] w-[calc(100vw-1.5rem)] max-w-sm overflow-hidden rounded-xl border border-border bg-surface shadow-2xl animate-fade-in md:absolute md:right-0 md:top-full md:mt-2 md:w-[22rem]">
        <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-2 px-4 py-2.5"><div><span className="text-xs font-semibold text-ink">Notifications</span><p className="mt-0.5 text-[10px] text-stone">{unreadCount ? `${unreadCount} unread` : 'All read'}</p></div><button type="button" onClick={() => void markAllRead()} disabled={!unreadCount} className="inline-flex items-center gap-1.5 rounded-full border border-border-bright bg-surface px-2.5 py-1 text-[10px] font-bold text-ink transition-colors hover:border-sage/40 hover:text-sage disabled:cursor-not-allowed disabled:opacity-45"><CheckCheck size={12} /> Mark all as read</button></div>
        <div className="max-h-96 overflow-y-auto">
          {loading ? <div className="flex justify-center px-4 py-6"><Loader2 size={18} className="animate-spin text-peri" /></div> : visibleNotifications.length === 0 ? <div className="px-4 py-6 text-center text-xs text-stone">You're all caught up</div> : visibleNotifications.map((notification) => {
            const tone = notificationTone(notification);
            const callId = audioCallId(notification);
            const canOpen = Boolean(callId || (notification.action_key && onNavigate));
            return <div key={notification.id} className={`flex gap-2.5 border-b border-border px-4 py-3 last:border-0 ${notification.read_at ? 'opacity-70' : ''}`}>
              {callId ? <PhoneCall size={16} className="mt-0.5 flex-shrink-0 text-sage" /> : tone === 'success' ? <CheckCircle2 size={16} className="mt-0.5 flex-shrink-0 text-sage" /> : tone === 'warning' ? <AlertTriangle size={16} className="mt-0.5 flex-shrink-0 text-coral" /> : notification.notification_type === 'message' ? <MessageCircle size={16} className="mt-0.5 flex-shrink-0 text-royal" /> : <Bell size={16} className="mt-0.5 flex-shrink-0 text-royal" />}
              <div className="min-w-0 flex-1"><div className="flex items-start gap-2"><p className="text-xs font-semibold leading-snug text-ink">{notification.title}</p>{!notification.read_at && <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-coral" />}</div><p className="mt-0.5 text-xs leading-relaxed text-stone">{notification.body}</p>{resident&&notification.notification_type==="arena_live"?<ArenaLiveActions metadata={notification.metadata} onRespond={()=>{void markRead(notification);setOpen(false);}}/>:canOpen ? <button type="button" onClick={() => void markRead(notification, true)} className="mt-2 inline-flex items-center gap-1 rounded-full border border-border-bright bg-surface-2 px-2.5 py-1 text-[10px] font-bold text-ink transition-colors hover:border-sage/40 hover:text-sage">{callId ? <PhoneCall size={11} /> : <CheckCheck size={11} />} {callId ? 'Open call' : notification.read_at ? 'Open' : 'Open and mark read'}</button> : !notification.read_at && <button type="button" onClick={() => void markRead(notification)} className="mt-2 inline-flex items-center gap-1 rounded-full border border-border-bright bg-surface-2 px-2.5 py-1 text-[10px] font-bold text-ink transition-colors hover:border-sage/40 hover:text-sage"><CheckCheck size={11} /> Mark as read</button>}</div>
            </div>;
          })}
        </div>
      </div></>}
    </div>
  );
}
