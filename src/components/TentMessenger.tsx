import { useAppBackLayer } from '../hooks/useAppBackLayer';
import { useState, useEffect, useCallback, useRef, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { fetchMessagePage, fetchConversationHiddenClaims, markMessagesRead, markConversationMessagesRead, sendTentMessage, editTentMessage, sendDirectMessage, editDirectMessage, sendTentGroupMessage, editTentGroupMessage, fetchPanelImageSetting, markOpenMessageNotificationsRead } from '../lib/queries';
import type { PanelImageSetting, Profile } from '../lib/types';
import { AtSign, X, Send, Loader2, PhoneCall, Users, Pencil, Check, ChevronUp, RefreshCw, Trophy, MessageCircle, ArrowLeft } from 'lucide-react';
import { cn } from '../lib/utils';
import { useMessaging } from '../context/MessagingContext';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';
import { revealHiddenChallenge } from '../lib/hiddenChallenges';
import { RelativeTime } from './RelativeTime';
import { PanelImageBackdrop } from './PanelImageBackdrop';
import { UserAvatar } from './UserAvatar';
import { setOpenMessageContext } from '../lib/messageOpenState';
import { requestAudioCall } from '../lib/audioCalls';
import { useMessageHistory } from '../hooks/useMessageHistory';
import type { ChatMessage, MessagePageOptions } from '../lib/messagePages';
import { openProfileCv } from '../lib/profileCv';
import { TentGroupInfo } from './TentGroupInfo';

function useChatScroll(messages: ChatMessage[], loadingOlder: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const stickToBottom = useRef(true);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (anchor.current && !loadingOlder) {
      element.scrollTop = anchor.current.top + element.scrollHeight - anchor.current.height;
      anchor.current = null;
    } else if (!anchor.current && stickToBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages, loadingOlder]);
  return {
    ref,
    onScroll: () => {
      const element = ref.current;
      if (element) stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60;
    },
    preserve: () => {
      const element = ref.current;
      if (element) anchor.current = { height: element.scrollHeight, top: element.scrollTop };
    },
  };
}

interface TentMessengerProps {
  recipient: Pick<Profile, 'id' | 'display_name' | 'avatar_url'>;
  embedded?: boolean;
  senderId: string;
  tentId?: string;
  onClose: () => void;
  onMessagesRead?: () => void;
}

export function TentMessenger({ recipient, senderId, tentId, onClose, onMessagesRead, embedded = false }: TentMessengerProps) {
  const { hasAccess, requireSubscription } = useSubscriptionAccess();
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [messageArtwork, setMessageArtwork] = useState<PanelImageSetting | null>(null);
  const revealedClaims = useRef(new Set<string>());
  useAppBackLayer(true, onClose, 30);
  const conversationKey = `${senderId}:${recipient.id}:${tentId || ''}`;
  const liveConversation = useRef(conversationKey);
  useEffect(() => {
    liveConversation.current = conversationKey;
    return () => { liveConversation.current = ''; };
  }, [conversationKey]);
  const onReadRef = useRef(onMessagesRead);
  onReadRef.current = onMessagesRead;
  const loadPage = useCallback(async (options: MessagePageOptions) => {
    const page = await fetchMessagePage({ userId: senderId, recipientId: recipient.id, tentId }, options);
    if (liveConversation.current !== conversationKey) return page;
    const unread = page.messages.filter(m => 'recipient_id' in m && m.recipient_id === senderId && !m.read_at);
    if (unread.length) {
      void markMessagesRead(tentId ? 'tent_messages' : 'direct_messages', senderId, unread.map(m => m.id))
        .then(() => markOpenMessageNotificationsRead({ sourceTable: tentId ? 'tent_messages' : 'direct_messages', senderId: recipient.id, tentId, userId: senderId }))
        .then(() => onReadRef.current?.()).catch(() => undefined);
    }
    const claimIds = page.messages.flatMap(m => (
      'recipient_id' in m && m.recipient_id === senderId && 'hidden_challenge_claim_id' in m
      && m.hidden_challenge_claim_id && !revealedClaims.current.has(m.hidden_challenge_claim_id)
        ? [m.hidden_challenge_claim_id] : []
    ));
    if (claimIds.length) {
      claimIds.forEach(id => revealedClaims.current.add(id));
      revealHiddenChallenge({ claimIds });
    }
    return page;
  }, [senderId, recipient.id, tentId, conversationKey]);
  const { messages, loading, loadingOlder, hasOlder, error, refresh: load, loadOlder, update } = useMessageHistory(loadPage, hasAccess);
  const scroll = useChatScroll(messages, loadingOlder);

  useEffect(() => {
    if (!hasAccess || tentId) return;
    let active = true;
    // Opening a conversation must still reveal a treasure attached to an older message.
    void fetchConversationHiddenClaims(senderId, recipient.id).then(claimIds => {
      if (!active) return;
      const unseen = claimIds.filter(id => !revealedClaims.current.has(id));
      unseen.forEach(id => revealedClaims.current.add(id));
      if (unseen.length) revealHiddenChallenge({ claimIds: unseen });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [hasAccess, senderId, recipient.id, tentId]);

  useEffect(() => {
    if (hasAccess) return;
    requireSubscription();
    onClose();
  }, [hasAccess, onClose, requireSubscription]);

  useEffect(() => {
    let active = true;
    void fetchPanelImageSetting('messages').then((image) => {
      if (active) setMessageArtwork(image);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!hasAccess) return;
    const context = tentId
      ? { kind: 'tent_direct' as const, senderId: recipient.id, tentId }
      : { kind: 'direct' as const, senderId: recipient.id };
    setOpenMessageContext(context);
    void markConversationMessagesRead(senderId, recipient.id, tentId)
      .then(() => markOpenMessageNotificationsRead({ sourceTable: tentId ? 'tent_messages' : 'direct_messages', senderId: recipient.id, tentId, userId: senderId }))
      .then(() => onReadRef.current?.()).catch(() => undefined);
    return () => setOpenMessageContext(null);
  }, [recipient.id, tentId, senderId, hasAccess]);

  useEffect(() => {
    if (!hasAccess) return;
    const table = tentId ? 'tent_messages' : 'direct_messages';
    const channelName = `chat_${tentId || 'direct'}_${senderId}_${recipient.id}`;
    const changed = (payload: { eventType: string; new: Record<string, unknown> }) => {
      const message = payload.new;
      const isConversation = (message.sender_id === senderId && message.recipient_id === recipient.id)
        || (message.sender_id === recipient.id && message.recipient_id === senderId);
      if (!isConversation || (tentId && message.tent_id !== tentId)) return;
      if (payload.eventType === 'UPDATE') update(String(message.id), message as Partial<ChatMessage>);
      else if (document.visibilityState === 'visible') void load();
    };
    const channel = supabase.channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter: `sender_id=eq.${senderId}` }, changed)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter: `recipient_id=eq.${senderId}` }, changed)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [hasAccess, tentId, senderId, recipient.id, load, update]);

  const handleSend = async () => {
    if (!requireSubscription()) return;
    if (!input.trim() || sending) return;
    setSending(true);setSendError('');
    try {
      if (tentId) await sendTentMessage(tentId, senderId, recipient.id, input.trim());
      else await sendDirectMessage(senderId, recipient.id, input.trim());
      setInput('');
      await load();
    } catch (e) {
      console.error('Send error:', e);
      const message = (e as { message?: string })?.message || '';
      if (message.includes("Choose the member's city")) setSendError('Switch to this resident’s region if your subscription allows it, then try again.');
      else if (message.includes('Confirm your home city')) setSendError('Confirm your home region in settings before messaging.');
      else setSendError('Unable to send this message. Please try again.');
    }
    setSending(false);
  };

  const handleEdit = async () => {
    if (!requireSubscription()) return;
    if (!editingId || !editingBody.trim() || sending) return;
    setSending(true);
    try {
      if (tentId) await editTentMessage(editingId, editingBody.trim());
      else await editDirectMessage(editingId, editingBody.trim());
      update(editingId, { body: editingBody.trim(), edited_at: new Date().toISOString() });
      setEditingId(null);
      setEditingBody('');
      await load();
    } catch (e) { console.error('Edit message error:', e); }
    setSending(false);
  };

  if (!hasAccess) return null;

  const panel = (
      <div data-artwork-theme={(messageArtwork)?.url ? 'night' : undefined}
        className={cn("relative isolate flex w-full flex-col overflow-hidden bg-bg", embedded ? "h-[calc(100dvh_-_var(--app-header-height,0px))]" : "z-[2147483001] max-h-[80vh] rounded-t-2xl border border-border shadow-xl animate-slide-up sm:max-w-md sm:rounded-2xl")}
        onClick={(e) => e.stopPropagation()}
      >
        <PanelImageBackdrop
          image={messageArtwork}
          opacityFallback={58}
          opacityOverride={Math.max(58, messageArtwork?.adjustments?.opacity ?? 0)}
          veilClassName="message-space-veil"
          textGradient={false}
        />
        {/* Header */}
        <div className="relative z-10 flex items-center justify-between border-b border-border bg-surface/[0.42] p-4 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <span className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center font-display text-sm font-bold text-brass">
              <UserAvatar userId={recipient.id} name={recipient.display_name} avatarUrl={recipient.avatar_url} className="h-full w-full border border-border" />

            </span>
            <div>
              <p className="font-display font-semibold text-ink text-sm">{recipient.display_name}</p>
              <p className="text-xs text-stone">{tentId ? 'Tent member' : 'Direct message'}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-surface-2 transition-colors">
            {embedded ? <ArrowLeft size={18} className="text-stone"/> : <X size={18} className="text-stone" />}
          </button>
        </div>

        {/* Messages */}
        <div ref={scroll.ref} onScroll={scroll.onScroll} className="relative z-10 min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {hasOlder && <button type="button" disabled={loadingOlder} className="btn-ghost mx-auto flex text-xs" onClick={() => { scroll.preserve(); void loadOlder(); }}><ChevronUp size={14} />{loadingOlder ? 'Loading...' : 'Earlier messages'}</button>}
          {error && <button type="button" className="flex items-center gap-2 text-xs text-coral" onClick={() => void load()}><RefreshCw size={14} />{error}</button>}
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-brass" /></div>
          ) : messages.length === 0 ? (
            <p className="text-sm text-stone text-center py-8">No messages yet. Say hello!</p>
          ) : (
            messages.map((m) => {
              const isMe = m.sender_id === senderId;
              return (
                <div key={m.id} className={cn('flex', isMe ? 'justify-end' : 'justify-start')}>
                  <div className={cn(
                    'max-w-[75%] px-3 py-2 rounded-lg text-sm',
                    isMe ? 'bg-brass/15 text-ink border border-brass/30' : 'bg-surface-2 text-ink border border-border',
                  )}>
                    {editingId === m.id ? (
                      <div className="flex items-end gap-2">
                        <textarea value={editingBody} onChange={(event) => setEditingBody(event.target.value)} className="input-field min-h-16 flex-1 text-sm" autoFocus />
                        <button type="button" onClick={() => void handleEdit()} disabled={!editingBody.trim() || sending} className="icon-btn" aria-label="Save message"><Check size={15} /></button>
                      </div>
                    ) : <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                    {isMe && editingId !== m.id && <button type="button" className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-peri" onClick={() => { setEditingId(m.id); setEditingBody(m.body); }}><Pencil size={10} /> Edit</button>}
                    <p className="mt-1 text-[10px] text-stone"><RelativeTime value={m.created_at} /></p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Input */}
        {sendError && <p role="alert" className="relative z-10 px-4 py-1 text-xs text-coral">{sendError}</p>}
        <div className="relative z-10 flex items-center gap-2 border-t border-border bg-surface/[0.42] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
            placeholder="Type a message…"
            className="input-field flex-1 text-sm"
          />
          <button onClick={handleSend} disabled={!input.trim() || sending} className="btn-primary p-2.5">
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </div>
      </div>
  );
  if (embedded) return panel;
  const modal = <div className="fixed inset-0 z-[2147483000] flex items-end sm:items-center justify-center bg-black/50 animate-fade-in" onClick={onClose}>{panel}</div>;

  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}

export function TentGroupMessenger({
  tentId,
  senderId,
  tentName,
  onClose,
  initialInfo = false,
  onNameChange,
  embedded = false,
  trophyContent,
  memberDetails,
  tentAvatarUrl,
  tentCode,
}: {
  tentId: string;
  senderId: string;
  tentName: string;
  onClose: () => void;
  initialInfo?: boolean;
  onNameChange?: (name: string) => void;
  embedded?: boolean;
  trophyContent?: ReactNode;
  memberDetails?: ReactNode;
  tentAvatarUrl?: string | null;
  tentCode?: string;
}) {
  const { hasAccess, requireSubscription } = useSubscriptionAccess();
  const [panel, setPanel] = useState<'chat' | 'members' | 'trophies'>(initialInfo ? 'members' : 'chat');
  const backToGroup = () => panel === 'chat' ? onClose() : setPanel('chat');
  useAppBackLayer(panel !== 'chat' || !embedded, backToGroup, 20);
  const [groupName, setGroupName] = useState(tentName);
  const [input, setInput] = useState('');
  const [sendError, setSendError] = useState('');
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [messageArtwork, setMessageArtwork] = useState<PanelImageSetting | null>(null);

  const loadPage = useCallback((options: MessagePageOptions) => fetchMessagePage({ userId: senderId, tentId }, options), [senderId, tentId]);
  const { messages, loading, loadingOlder, hasOlder, error, refresh: load, loadOlder, update } = useMessageHistory(loadPage, hasAccess);
  const scroll = useChatScroll(messages, loadingOlder);
  const scrollRef = scroll.ref;
  useLayoutEffect(() => {
    if (panel === 'chat' && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [panel, scrollRef]);

  useEffect(() => {
    // The embedded tent remains accessible to every member; only messaging
    // continues to follow the existing subscription permission.
    if (hasAccess || embedded || panel !== 'chat') return;
    requireSubscription();
    onClose();
  }, [hasAccess, embedded, panel, onClose, requireSubscription]);

  useEffect(() => { setGroupName(tentName); }, [tentName]);

  useEffect(() => {
    let active = true;
    void fetchPanelImageSetting('messages').then((image) => {
      if (active) setMessageArtwork(image);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!hasAccess || panel !== 'chat') return;
    setOpenMessageContext({ kind: 'tent_group', tentId });
    void markOpenMessageNotificationsRead({
      sourceTable: 'tent_group_messages',
      tentId,
      userId: senderId,
    }).catch(() => undefined);
    return () => setOpenMessageContext(null);
  }, [tentId, hasAccess, panel, senderId]);

  useEffect(() => {
    if (!hasAccess) return;
    const channel = supabase
      .channel(`tent_group_messages_${tentId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tent_group_messages', filter: `tent_id=eq.${tentId}` }, payload => {
        if (payload.eventType === 'UPDATE') update(String(payload.new.id), payload.new as Partial<ChatMessage>);
        else if (document.visibilityState === 'visible') {
          void load();
          if (panel === 'chat') void markOpenMessageNotificationsRead({ sourceTable: 'tent_group_messages', tentId, userId: senderId }).catch(() => undefined);
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [hasAccess, load, tentId, update, panel, senderId]);

  const handleSend = async () => {
    if (!requireSubscription()) return;
    if (!input.trim() || sending) return;
    setSending(true);
    setSendError('');
    try {
      await sendTentGroupMessage(tentId, senderId, input.trim());
      setInput('');
      await load();
    } catch (e) {
      setSendError('Message could not be sent. Please try again.');
      console.error('Group send error:', e);
    }
    setSending(false);
  };

  const handleEdit = async () => {
    if (!requireSubscription()) return;
    if (!editingId || !editingBody.trim() || sending) return;
    setSending(true);
    try {
      await editTentGroupMessage(editingId, editingBody.trim());
      update(editingId, { body: editingBody.trim(), edited_at: new Date().toISOString() });
      setEditingId(null);
      setEditingBody('');
      await load();
    } catch (e) { console.error('Edit group message error:', e); }
    setSending(false);
  };

  if (!hasAccess && !embedded && panel === 'chat') return null;

  const chatPanel = (
      <div data-tent-interface="chat-first" data-artwork-theme={(messageArtwork)?.url ? 'night' : undefined}
        className={cn('relative isolate flex w-full flex-col overflow-hidden border border-border bg-bg', embedded ? 'h-[calc(100dvh_-_var(--app-header-height,0px))] border-0 rounded-none' : 'z-[2147483001] h-[100dvh] max-h-[100dvh] shadow-xl animate-slide-up sm:h-[82vh] sm:max-w-lg sm:rounded-2xl')}
        onClick={(event) => { if (!embedded) event.stopPropagation(); }}
      >
        <PanelImageBackdrop
          image={messageArtwork}
          opacityFallback={58}
          opacityOverride={Math.max(58, messageArtwork?.adjustments?.opacity ?? 0)}
          veilClassName="message-space-veil"
          textGradient={false}
        />
        <header className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/90 px-3 py-3 backdrop-blur-sm">
          {embedded && <button type="button" onClick={backToGroup} className="icon-btn h-9 w-9 shrink-0" aria-label={panel === 'chat' ? 'Back to chats' : 'Back to tent chat'}><ArrowLeft size={19}/></button>}
          <button type="button" onClick={() => setPanel('chat')} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-label="Return to tent chat">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-brass/25 bg-brass-soft text-brass">
              {tentAvatarUrl ? <img src={tentAvatarUrl} alt="" className="h-full w-full object-cover"/> : <MessageCircle size={18} />}
            </div>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-ink">{groupName}</p>
              {tentCode && tentCode !== groupName && <p className="truncate text-[10px] font-semibold text-stone">{tentCode}</p>}
            </div>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => setPanel(panel === 'members' ? 'chat' : 'members')} className={cn('icon-btn h-10 w-10', panel === 'members' && 'bg-peri-soft text-peri')} aria-pressed={panel === 'members'} aria-label="Tent members" title="Tent members"><Users size={19}/></button>
            {trophyContent && <button type="button" onClick={() => setPanel(panel === 'trophies' ? 'chat' : 'trophies')} className={cn('icon-btn h-10 w-10 text-gold', panel === 'trophies' && 'bg-gold-soft')} aria-pressed={panel === 'trophies'} aria-label="Tent trophies" title="Tent trophies"><Trophy size={19}/></button>}
            <button type="button" onClick={() => { if (requireSubscription()) requestAudioCall('tent', tentId); }} className="icon-btn h-10 w-10 text-sage" aria-label="Ring this tent" title="Ring this tent"><PhoneCall size={18}/></button>
            {!embedded && <button type="button" onClick={onClose} className="icon-btn h-10 w-10" aria-label="Close tent chat"><X size={18}/></button>}
          </div>
        </header>

        {panel === 'members' ? <TentGroupInfo tentId={tentId} viewerId={senderId} onBack={() => setPanel('chat')} onNameChange={(name) => { setGroupName(name); onNameChange?.(name); }}>{memberDetails}</TentGroupInfo>
          : panel === 'trophies' ? <div className="relative z-10 min-h-0 flex-1 overflow-y-auto p-3"><button type="button" onClick={() => setPanel('chat')} className="btn-ghost mb-3 text-xs"><MessageCircle size={15}/> Back to chat</button>{trophyContent}</div>
          : !hasAccess ? <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-5 text-center"><MessageCircle size={32} className="text-peri"/><p className="text-sm font-semibold text-ink">Renew your subscription to use tent messaging.</p><button className="btn-primary" type="button" onClick={() => requireSubscription()}>View subscription</button></div> : <>
        <div ref={scroll.ref} onScroll={scroll.onScroll} className="relative z-10 min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {hasOlder && <button type="button" disabled={loadingOlder} className="btn-ghost mx-auto flex text-xs" onClick={() => { scroll.preserve(); void loadOlder(); }}><ChevronUp size={14} />{loadingOlder ? 'Loading...' : 'Earlier messages'}</button>}
          {error && <button type="button" className="flex items-center gap-2 text-xs text-coral" onClick={() => void load()}><RefreshCw size={14} />{error}</button>}
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-brass" /></div>
          ) : messages.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone">No messages yet. Start the tent conversation.</p>
          ) : messages.map((message) => {
            const isMe = message.sender_id === senderId;
            return (
              <div key={message.id} className={cn('flex items-end gap-2', isMe ? 'justify-end' : 'justify-start')}>
                {!isMe && (
                  <span className="relative flex h-7 w-7 flex-shrink-0 items-center justify-center text-[10px] font-bold text-brass">
                    <UserAvatar userId={message.sender_id} name={message.sender?.display_name || 'Tent member'} avatarUrl={message.sender?.avatar_url} className="h-full w-full border border-border" />

                  </span>
                )}
                <div className={cn(
                  'max-w-[78%] rounded-xl border px-3 py-2 text-sm',
                  isMe ? 'border-brass/30 bg-brass/15 text-ink' : 'border-border bg-surface-2 text-ink',
                )}>
                  {!isMe && <p className="mb-1 text-[10px] font-bold text-stone">{message.sender?.display_name || 'Tent member'}</p>}
                  {editingId === message.id ? (
                    <div className="flex items-end gap-2">
                      <textarea value={editingBody} onChange={(event) => setEditingBody(event.target.value)} className="input-field min-h-16 flex-1 text-sm" autoFocus />
                      <button type="button" onClick={() => void handleEdit()} disabled={!editingBody.trim() || sending} className="icon-btn" aria-label="Save message"><Check size={15} /></button>
                    </div>
                  ) : <p className="whitespace-pre-wrap break-words">{message.body}</p>}
                  {isMe && editingId !== message.id && <button type="button" className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-peri" onClick={() => { setEditingId(message.id); setEditingBody(message.body); }}><Pencil size={10} /> Edit</button>}
                  <p className="mt-1 text-[10px] text-stone"><RelativeTime value={message.created_at} /></p>
                </div>
              </div>
            );
          })}
        </div>

        {sendError && <p role="alert" className="relative z-10 px-4 py-1 text-xs text-coral">{sendError}</p>}
        <div className="relative z-10 flex items-center gap-2 border-t border-border bg-surface/[0.42] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
          <button
            type="button"
            onClick={() => setInput((current) => /(^|\s)@all(?:\s|$)/i.test(current) ? current : `${current}${current && !/\s$/.test(current) ? ' ' : ''}@all `)}
            className="icon-btn flex-shrink-0"
            aria-label="Mention everyone in this tent"
            title="Mention everyone in this tent"
          >
            <AtSign size={16} />
          </button>
          <input
            type="text"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void handleSend(); } }}
            placeholder="Message the tent..."
            className="input-field flex-1 text-sm"
          />
          <button onClick={handleSend} disabled={!input.trim() || sending} className="btn-primary p-2.5" aria-label="Send tent message">
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </div></>}
      </div>
  );

  if (embedded) return chatPanel;
  const modal = <div className="fixed inset-0 z-[2147483000] flex items-end justify-center bg-black/50 animate-fade-in sm:items-center" onClick={onClose}>{chatPanel}</div>;
  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}

// Avatar with click-to-message popup
export function TentAvatar({
  member,
  currentUserId,
  tentId,
  size = 'md',
  showName = false,
  onOpenChange,
}: {
  member: { user_id: string; profiles?: Profile } | Profile;
  currentUserId: string;
  tentId: string;
  size?: 'sm' | 'md' | 'lg';
  showName?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { unreadBySender } = useMessaging();
  const { requireSubscription } = useSubscriptionAccess();

  const userId = 'user_id' in member ? member.user_id : (member as Profile).id;
  const profile = ('user_id' in member ? member.profiles : member) as Profile | undefined;
  const memberName = profile?.display_name || 'Full Circle member';

  const sizeClass = size === 'sm' ? 'w-8 h-8 text-xs' : size === 'lg' ? 'w-14 h-14 text-lg' : 'w-10 h-10 text-sm';
  const isMe = userId === currentUserId;
  const unreadCount = !isMe ? unreadBySender[userId] || 0 : 0;

  return (
    <>
      <button
        onClick={(event) => {
          event.stopPropagation();
          openProfileCv(userId, { tentId, onOpenChange, requireSubscription });
        }}
        className={cn(
          'inline-flex items-center gap-2 group',
          !isMe && 'cursor-pointer',
          isMe && 'cursor-default',
        )}
        title={`Open ${memberName}'s profile`}
      >
        <span className="relative inline-flex shrink-0">
          <UserAvatar
            profileClickable={false}
            userId={userId}
            name={memberName}
            avatarUrl={profile?.avatar_url}
            awardBadgeSize={size === 'lg' ? 'md' : 'sm'}
            className={cn(
            'rounded-full border-2 border-border shadow-sm transition-all',
            sizeClass,
            !isMe && 'group-hover:ring-2 group-hover:ring-brass/50',
          )}
          />
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 z-10 inline-flex min-h-4 min-w-4 items-center justify-center rounded-full border border-bg bg-coral px-1 text-[9px] font-black leading-none text-white shadow-md">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </span>
        {showName && <span className="text-sm text-ink font-medium">{memberName}</span>}
      </button>
    </>
  );
}

export function MessageAvatar({
  profile,
  currentUserId,
  size = 'sm',
  showName = false,
  className,
  onOpenChange,
  showCurrentAward = true,
}: {
  profile: Profile;
  currentUserId?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showName?: boolean;
  className?: string;
  onOpenChange?: (open: boolean) => void;
  showCurrentAward?: boolean;
}) {
  const { unreadBySender } = useMessaging();
  const { requireSubscription } = useSubscriptionAccess();
  const sizeClass = size === 'xs' ? 'h-4 w-4 text-[7px]' : size === 'sm' ? 'w-9 h-9 text-xs' : size === 'lg' ? 'w-14 h-14 text-lg' : 'w-10 h-10 text-sm';
  const isMe = profile.id === currentUserId;
  const unreadCount = !isMe && currentUserId ? unreadBySender[profile.id] || 0 : 0;

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          openProfileCv(profile.id, { onOpenChange, requireSubscription });
        }}
        className={cn('inline-flex items-center gap-2 group cursor-pointer', className)}
        title={`Open ${profile.display_name}'s profile`}
      >
        <span className="relative inline-flex shrink-0">
          <UserAvatar
            profileClickable={false}
            userId={profile.id}
            name={profile.display_name}
            avatarUrl={profile.avatar_url}
            showAwardBadge={showCurrentAward}
            awardBadgeSize={size === 'xs' ? 'xs' : size === 'lg' ? 'md' : 'sm'}
            className={cn('rounded-full border-2 border-border shadow-sm transition-all', sizeClass, !isMe && currentUserId && 'group-hover:ring-2 group-hover:ring-brass/50')}
          />
          {unreadCount > 0 && (
            <span className={cn(
              'absolute z-10 inline-flex items-center justify-center rounded-full border border-bg bg-coral font-black leading-none text-white shadow-md',
              size === 'xs' ? '-right-1 -top-1 min-h-3 min-w-3 px-0.5 text-[7px]' : '-right-1 -top-1 min-h-4 min-w-4 px-1 text-[9px]',
            )}>
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </span>
        {showName && <span className="text-sm text-ink font-medium">{profile.display_name}</span>}
      </button>
    </>
  );
}
