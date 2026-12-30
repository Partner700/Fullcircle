import { APP_OVERLAY_BACK_EVENT } from '../lib/appBackNavigation';
import { requestAppNavigation } from '../lib/appNavigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Award, BadgeCheck, Coins, Flame, Hash, Loader2, MessageCircle, Save, Swords, Target, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { assignPlayerNumber, fetchPanelImageSetting, fetchProfileCv, getSubscriptionStatus } from '../lib/queries';
import { OPEN_PROFILE_CV_EVENT, takeProfileRequest } from '../lib/profileCv';
import type { PanelImageSetting, ProfileCvData, Profile } from '../lib/types';
import { useMessaging } from '../context/MessagingContext';
import { subscriptionIsExpired } from '../context/SubscriptionAccessContext';
import { TentMessenger } from './TentMessenger';
import { formatDenarii, formatPlayerNumber } from '../lib/utils';
import { ChiRhoMark } from './ChiRhoMark';
import { PanelImageBackdrop } from './PanelImageBackdrop';
import { TentHouseSymbol } from './TentHouseSymbol';
import { UserAvatar } from './UserAvatar';

function ProfileMeasure({
  icon: Icon,
  value,
  label,
  explanation,
  accent,
}: {
  icon: typeof Coins | typeof ChiRhoMark;
  value: string;
  label: string;
  explanation: string;
  accent: string;
}) {
  return (
    <article className="profile-cv-measure">
      <span className="profile-cv-measure-icon" style={{ color: accent, backgroundColor: `${accent}1f` }}>
        <Icon size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-black uppercase text-stone">{label}</span>
        <strong className="profile-cv-value block font-display font-black text-ink">{value}</strong>
      </span>
      <span className="profile-cv-explanation text-stone">{explanation}</span>
    </article>
  );
}

export function ProfileCvHost() {
  const { profile, role, refreshProfile } = useAuth();
  const [targetId, setTargetId] = useState<string | null>(null);
  const [data, setData] = useState<ProfileCvData | null>(null);
  const [artwork, setArtwork] = useState<PanelImageSetting | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [numberInput, setNumberInput] = useState('');
  const [numberError, setNumberError] = useState('');
  const [assigningNumber, setAssigningNumber] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const requestRef = useRef<ReturnType<typeof takeProfileRequest>>(null);
  const [conversation, setConversation] = useState<{ recipient: Profile; tentId?: string } | null>(null);
  const [messageError, setMessageError] = useState('');
  const [checkingMessage, setCheckingMessage] = useState(false);
  const { unreadBySender, refreshDirectUnread } = useMessaging();

  const close = useCallback(() => {
    requestRef.current?.onOpenChange?.(false);
    requestRef.current = null;
    setConversation(null);
    setTargetId(null);
    setData(null);
    setError('');
    setNumberError('');
  }, []);

  useEffect(() => {
    if (!targetId && !conversation) return;
    const back = (event: Event) => { event.preventDefault(); close(); };
    window.addEventListener(APP_OVERLAY_BACK_EVENT, back);
    return () => window.removeEventListener(APP_OVERLAY_BACK_EVENT, back);
  }, [targetId, conversation, close]);

  useEffect(() => {
    const open = () => {
      const request = takeProfileRequest();
      if (!profile?.id || !request) return;
      requestRef.current?.onOpenChange?.(false);
      requestRef.current = request;
      request.onOpenChange?.(true);
      setConversation(null);
      setMessageError('');
      setCheckingMessage(false);
      setTargetId(request.userId || profile.id);
    };
    window.addEventListener(OPEN_PROFILE_CV_EVENT, open);
    open();
    return () => window.removeEventListener(OPEN_PROFILE_CV_EVENT, open);
  }, [profile?.id]);

  useEffect(() => {
    if (!conversation) return;
    document.body.dataset.fullCircleMessengerOpen = 'true';
    return () => { delete document.body.dataset.fullCircleMessengerOpen; };
  }, [conversation]);

  const openMessage = async () => {
    if (!data || !profile?.id || data.user_id === profile.id || checkingMessage) return;
    const request = requestRef.current;
    setMessageError('');
    setCheckingMessage(true);
    try {
      if (request?.requireSubscription && !request.requireSubscription()) { setMessageError('Renew your subscription to send messages.'); return; }
      if (role === 'cadet' || role === 'sentry') {
        if (subscriptionIsExpired(await getSubscriptionStatus(profile.id))) {
          setMessageError('Renew your subscription to send messages.');
          return;
        }
      }
      if (requestRef.current !== request) return;
      if (role === 'cadet' || role === 'sentry') requestAppNavigation('chats', { recipient_id: data.user_id, tent_id: request?.tentId });
      else setConversation({ recipient: { id: data.user_id, display_name: data.display_name, avatar_url: data.avatar_url, email: null, whatsapp_number: null, created_at: data.member_since }, tentId: request?.tentId });
      setTargetId(null);
      setData(null);
    } catch { setMessageError('Unable to open messages. Please try again.'); }
    finally { setCheckingMessage(false); }
  };

  useEffect(() => {
    if (!targetId) return;
    let active = true;
    setLoading(true);
    setError('');
    setNumberError('');
    setNumberInput('');
    setData(null);
    void fetchProfileCv(targetId)
      .then((result) => {
        if (!active) return;
        setData(result);
        setNumberInput(result.player_number ? String(result.player_number) : '');
      })
      .catch(() => { if (active) setError('This profile could not be opened. Please try again.'); })
      .finally(() => { if (active) setLoading(false); });
    void fetchPanelImageSetting('profile')
      .then((result) => { if (active) setArtwork(result); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [targetId]);

  const savePlayerNumber = async () => {
    if (!targetId || role !== 'instructor' || assigningNumber) return;
    const number = Number(numberInput);
    if (!Number.isInteger(number) || number < 1 || number > 999) {
      setNumberError('Enter a number from 001 to 999.');
      return;
    }
    setAssigningNumber(true);
    setNumberError('');
    try {
      await assignPlayerNumber(targetId, number);
      const refreshed = await fetchProfileCv(targetId);
      setData(refreshed);
      setNumberInput(String(refreshed.player_number || number));
      if (targetId === profile?.id) await refreshProfile();
    } catch (reason) {
      setNumberError(reason instanceof Error ? reason.message : 'That number could not be assigned.');
    } finally {
      setAssigningNumber(false);
    }
  };

  useEffect(() => {
    if (!targetId) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') {
        const elements = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex="0"], a[href]') || []);
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus({ preventScroll: true });
    };
  }, [close, targetId]);

  if (conversation && profile?.id) return <TentMessenger recipient={conversation.recipient} senderId={profile.id} tentId={conversation.tentId} onClose={close} onMessagesRead={refreshDirectUnread} />;
  if (!targetId || typeof document === 'undefined') return null;

  return createPortal(
    <div className="profile-cv-overlay fixed inset-0 z-[2147483500] flex items-center justify-center bg-navy/72 p-3 backdrop-blur-sm animate-fade-in" onClick={close}>
      <section ref={panelRef} data-artwork-theme={(artwork)?.url ? 'night' : undefined}
        className="profile-cv-panel relative isolate w-full overflow-auto rounded-lg border border-border-bright bg-bg/[0.45] shadow-2xl animate-fade-in"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={data ? `${data.display_name}'s profile` : 'Full Circle profile'}
      >
        <PanelImageBackdrop
          image={artwork}
          opacityFallback={58}
          opacityOverride={Math.max(58, artwork?.adjustments?.opacity ?? 0)}
          veilClassName="profile-cv-veil"
          textGradient={false}
        />
        <header className="profile-cv-header relative z-10 flex items-center justify-between border-b border-border">
          <p className="text-[10px] font-bold uppercase text-stone">Full Circle Profile</p>
          <button ref={closeButtonRef} type="button" onClick={close} className="icon-btn" aria-label="Close profile"><X size={17} /></button>
        </header>

        <div className="profile-cv-body relative z-10">
          {loading ? (
            <div className="flex min-h-[12rem] flex-col items-center justify-center gap-3 text-stone">
              <Loader2 size={24} className="animate-spin text-gold" />
              <p className="text-xs font-semibold">Opening profile</p>
            </div>
          ) : error ? (
            <div className="flex min-h-[12rem] items-center justify-center text-center text-sm text-coral">{error}</div>
          ) : data ? (
            <>
              <div className="profile-cv-identity">
                <UserAvatar profileClickable={false} userId={data.user_id} name={data.display_name} avatarUrl={data.avatar_url} className="profile-cv-avatar shrink-0 border border-border-bright" loading="eager" />
                <div className="min-w-0 flex-1">
                  <h2 className="profile-cv-name font-display font-bold text-ink">{data.display_name}</h2>
                  <p className="mt-1 text-[10px] font-semibold capitalize text-stone">{data.role}</p>
                  <div className="mt-1 flex items-center gap-1.5">
                    {data.tent_house_id && <TentHouseSymbol houseId={data.tent_house_id} size={16} />}
                    {data.tent_name && <span className="min-w-0 break-words text-[10px] font-semibold text-stone">{data.tent_name}</span>}
                  </div>
                  {data.stats_visible && <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-peri" title="Labarum">
                    <ChiRhoMark size={14} /><span className="tabular-nums">{data.marks.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>}
                </div>
              </div>

              <div className="profile-cv-player-number">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-peri-soft text-peri"><Hash size={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[9px] font-black uppercase text-stone">Resident / Player Number</span>
                  <strong className="block font-display text-sm font-black tabular-nums text-ink">{formatPlayerNumber(data.player_number)}</strong>
                </span>
                {role === 'instructor' && !data.player_number && (
                  <span className="flex items-center gap-1.5">
                    <input
                      value={numberInput}
                      onChange={(event) => setNumberInput(event.target.value.replace(/\D/g, '').slice(0, 3))}
                      inputMode="numeric"
                      className="input-field h-8 w-16 px-2 py-1 text-center text-xs tabular-nums"
                      placeholder="001"
                      aria-label="Assign player number"
                    />
                    <button type="button" onClick={() => void savePlayerNumber()} disabled={assigningNumber} className="icon-btn h-8 w-8" title="Assign player number" aria-label="Assign player number">
                      {assigningNumber ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    </button>
                  </span>
                )}
              </div>
              {numberError && <p role="alert" className="mt-1 text-[10px] text-coral">{numberError}</p>}

              {data.stats_visible && <div className="profile-cv-measures">
                <ProfileMeasure icon={Flame} label="Streak" value={`${data.current_streak} days`} explanation="Days the Bible has been read consistently" accent="#ef6a4d" />
                <ProfileMeasure icon={BadgeCheck} label="Figs" value={data.total_figs.toLocaleString()} explanation="Bible questions answered correctly" accent="#7c8cff" />
                <ProfileMeasure icon={Swords} label="Rhudes" value={data.rhudes.toLocaleString()} explanation="Bible duels won" accent="#5bad7f" />
                {data.wallet_visible && <ProfileMeasure icon={Coins} label="Denarii" value={formatDenarii(data.total_denarii)} explanation="Coins earned from daily Bible interactions" accent="#f5b731" />}
                <ProfileMeasure icon={Target} label="Challenges" value={data.completed_challenges.toLocaleString()} explanation="Approved real-life challenges putting God's Word into practice" accent="#5bad7f" />
                <ProfileMeasure icon={Award} label="Awards" value={data.awards_count === null ? '—' : data.awards_count.toLocaleString()} explanation="Lifetime individual honors earned" accent="#d6a849" />
              </div>}

              <p className="profile-cv-footer text-[10px] text-stone">
                Resident since {new Date(data.member_since).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </p>
              {data.user_id !== profile?.id && <div className="mt-4 border-t border-border pt-3">
                <button type="button" disabled={checkingMessage} onClick={() => void openMessage()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-peri px-4 py-3 text-sm font-bold text-navy disabled:opacity-60">
                  {checkingMessage ? <Loader2 size={17} className="animate-spin" /> : <MessageCircle size={17} />} Message
                  {!!unreadBySender[data.user_id] && <span className="rounded-full bg-coral px-2 py-0.5 text-xs text-white">{unreadBySender[data.user_id]}</span>}
                </button>
                {messageError && <p role="alert" className="mt-2 text-xs text-coral">{messageError}</p>}
              </div>}
            </>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  );
}
