import { AnnouncementVideoPlayer, BlurredArtworkBackdrop, getAnnouncementVideos, ResidentVideoWidget, VideoArtworkBackdrop } from '../../components/ResidentVideoWidget';
import { isWelcomeFlyerAnnouncement, parseWelcomeFlyer } from '../../lib/welcomeFlyers';
import type { AnnouncementVideo } from '../../lib/videoAnnouncement';
import { GamePoints } from '../../components/GamePoints';
import { useState, useEffect, useCallback, useRef, type ReactNode, type TouchEvent } from 'react';
import { useAuth } from '../../context/AuthContext';
import { StatCard, SectionHeader, EmptyState } from '../../components/AppShell';
import { TentHouseBadge, TentHouseSymbol } from '../../components/TentHouseSymbol';
import { SealBullet, ScrollEdge } from '../../components/AncientMotifs';
import { QuoteReactions, type QuoteReactionState } from '../../components/QuoteReactions';
import { BirthdayReactions } from '../../components/BirthdayReactions';
import { QuoteAuthorStats } from '../../components/QuoteAuthorStats';
import { QuoteMeditationButton } from '../../components/QuoteMeditationButton';
import { QuoteReleaseTime } from '../../components/QuoteReleaseTime';
import { VallumText } from '../../components/ChiRhoMark';
import { PanelImageBackdrop } from '../../components/PanelImageBackdrop';
import { RecentAwardsPanel } from '../../components/RecentAwardsPanel';
import { FcxExperienceSlide } from '../../components/FcxExperience';
import { useInterTentWelcomeSlide } from '../../components/InterTentWelcomeSlide';
import { interTentWelcomeArtwork } from '../../lib/panelImages';
import { QuizResponders } from '../../components/QuizResponders';
import { CurrentUserAvatarMarker } from '../../components/CurrentUserAvatarMarker';
import { UserAvatar } from '../../components/UserAvatar';
import { useAutoAdvance } from '../../hooks/useAutoAdvance';
import { fetchNarrative, fetchDailyRecords, fetchLedgerEntries, fetchGameAttempts, fetchChallengeSubmission, fetchStrictStreak, fetchDailyQuoteFeed, fetchAnnouncements, fetchPanelImageSettings, fetchDailyQuoteReactions, reactToDailyQuote, fetchDailyQuoteComments, commentOnDailyQuote, editDailyQuoteComment, deleteDailyQuoteComment, deleteDailyVerseComment, fetchDailyVerseReactions, reactToDailyVerse, fetchDailyVerseComments, commentOnDailyVerse, editDailyVerseComment, fetchActiveFcxExperience, fetchAwards, fetchLatestWeeklyQuizRankings } from '../../lib/queries';
import { getRemovalState, formatDenarii, formatNumericDate, getDayType, cn } from '../../lib/utils';
import { getPersonalTodayISODate as getTodayISODate } from '../../lib/personalDeadlineClock';
import { publicAsset } from '../../lib/publicAsset';
import { updateReactionOptimistically } from '../../lib/reactionState';
import { openProfileCv } from '../../lib/profileCv';
import { subscribeToScopedChanges } from '../../lib/scopedRealtime';
import { supabase } from '../../lib/supabase';
import { DAILY_GAME_LEVELS, morningCallRewardDenarii, MEDITATION_REWARD_DENARII } from '../../lib/constants';
import {
  announceNewcomerGuidanceAction,
  NEWCOMER_GUIDANCE_HERO_EVENT,
  type NewcomerGuidanceHeroTarget,
} from '../../lib/newcomerGuidance';
import type { DailyNarrative, DailyRecord, DenariiLedgerEntry, GameAttempt, ChallengeSubmission, Tent, TentMember, Profile, StreakInfo, DailyQuoteFeedItem, ScheduledAnnouncement, PanelImageSetting, FcxExperience, AwardWithRecipient, WeeklyQuizRanking } from '../../lib/types';
import {
  Flame, Coins, BookOpen, Gamepad2, CheckCircle2, Circle, Calendar,
  TrendingUp, FileQuestion, Target, Sunrise, Moon, Trophy,
  Quote, Megaphone, Tent as TentIcon, ShoppingBag, Award, Contact,
} from 'lucide-react';

type Tab = 'dashboard' | 'narrative' | 'bible' | 'streak' | 'games' | 'game' | 'arena' | 'story' | 'quiz' | 'tent' | 'leaderboard' | 'awards' | 'store';
const fetchVerseCommentsForWelcome = (_quoteUserId: string, quoteRecordDate: string) => fetchDailyVerseComments(quoteRecordDate);

export type DashboardHeroSlide =
  | { id: string; kind: 'welcome' }
  | { id: string; kind: 'custom'; content: ReactNode; image?: PanelImageSetting | null; veilClassName?: string; blurredArtwork?: string }
  | { id: string; kind: 'fcx'; experience: FcxExperience }
  | { id: string; kind: 'quiz_podium'; rankings: WeeklyQuizRanking[]; division: 'Cadets' | 'Sentries' }
  | { id: string; kind: 'honors'; awards: AwardWithRecipient[] }
  | { id: string; kind: 'verse'; narrative: DailyNarrative }
  | { id: string; kind: 'video'; video: AnnouncementVideo }
  | { id: string; kind: 'announcement'; announcement: ScheduledAnnouncement }
  | { id: string; kind: 'quote'; quote: DailyQuoteFeedItem; featured?: boolean };

const slideHasBlurredArtwork = (slide?: DashboardHeroSlide) =>
  slide?.kind === 'video' || (slide?.kind === 'custom' && !!slide.blurredArtwork);

const STARTUP_WELCOME_ARTWORK: PanelImageSetting = {
  url: publicAsset('fullcircle-startup-artwork.jpeg'),
  positionX: 50,
  positionY: 50,
};

const REMINDER_ANNOUNCEMENT_TYPES = new Set([
  'morning_call',
  'midday_reminder',
  'evening_reminder',
  'daily_game_reminder',
  'weekly_quiz_reminder',
]);

interface Props {
  denariiTotal: number;
  currentStreak: number;
  tentInfo: { tent: (Tent & { tent_houses?: any }) | null; members: (TentMember & { profiles: Profile })[] };
  onNavigate: (tab: Tab) => void;
  onRefreshDenarii: () => void;
  refreshKey?: number;
  notificationBadges?: Record<string, number>;
}

export function CadetDashboard({ denariiTotal, currentStreak, tentInfo, onNavigate, refreshKey = 0, notificationBadges = {} }: Props) {
  const { profile } = useAuth();
  const championshipSlide=useInterTentWelcomeSlide(profile?.id,()=>onNavigate('arena'));
  const [narrative, setNarrative] = useState<DailyNarrative | null>(null);
  const [records, setRecords] = useState<DailyRecord[]>([]);
  const [ledger, setLedger] = useState<DenariiLedgerEntry[]>([]);
  const [games, setGames] = useState<GameAttempt[]>([]);
  const [challenge, setChallenge] = useState<ChallengeSubmission | null>(null);
  const [streakData, setStreakData] = useState<{ current_streak: number; longest_streak: number; consecutive_inactive: number; cumulative_inactive: number } | null>(null);
  const [quotes, setQuotes] = useState<DailyQuoteFeedItem[]>([]);
  const [announcements, setAnnouncements] = useState<ScheduledAnnouncement[]>([]);
  const [fcxExperience, setFcxExperience] = useState<FcxExperience | null>(null);
  const [monthlyHonors, setMonthlyHonors] = useState<AwardWithRecipient[]>([]);
  const [quizPodium, setQuizPodium] = useState<WeeklyQuizRanking[]>([]);
  const [panelImages, setPanelImages] = useState<Record<string, PanelImageSetting>>({});
  const [quoteReactions, setQuoteReactions] = useState<Record<string, QuoteReactionState>>({});
  const [verseReactions, setVerseReactions] = useState<Record<string, QuoteReactionState>>({});
  const [reactingQuote, setReactingQuote] = useState<string | null>(null);
  const [reactingVerse, setReactingVerse] = useState<string | null>(null);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [heroHeld, setHeroHeld] = useState(false);
  const [heroDialogOpen, setHeroDialogOpen] = useState(false);
  const [heroGuidePaused, setHeroGuidePaused] = useState(false);
  const hasLoadedRef = useRef(false);
  const loadRequestRef = useRef<Promise<void> | null>(null);
  const lastForegroundRefreshRef = useRef(0);

  const today = getTodayISODate();
  const todayDate = new Date(today+'T12:00:00');
  const dayType = getDayType(today);

  const load = useCallback(() => {
    if (!profile) return Promise.resolve();
    if (loadRequestRef.current) return loadRequestRef.current;

    const request = (async () => {
      // Let the dashboard become interactive immediately. Reading content and
      // artwork are the first network priority; secondary stats fill in after.
      await Promise.allSettled([
        fetchNarrative(today).then((narrative) => {
          setNarrative(narrative);
          if (narrative?.verse_of_day) {
            void fetchDailyVerseReactions([narrative.narrative_date], profile.id)
              .then(setVerseReactions)
              .catch(() => undefined);
          }
        }),
        fetchDailyQuoteFeed(100).then((quotes) => {
          setQuotes(quotes);
          if (quotes.length) {
            void fetchDailyQuoteReactions(quotes, profile.id)
              .then(setQuoteReactions)
              .catch(() => undefined);
          }
        }),
        fetchPanelImageSettings([
          'welcome', 'arena', 'intertent_welcome', 'fcx', 'honors', 'verse', 'quiz', 'announcement', 'quote', 'meditation', 'progress', 'reading', 'recent_denarii', 'quick_links',
          'morning_call', 'midday_reminder', 'evening_reminder', 'daily_game_reminder', 'weekly_quiz_reminder', 'quote_of_day', 'streakboard_release',
        ]).then(setPanelImages),
      ]);

      await Promise.allSettled([
        fetchDailyRecords(profile.id, `${today.slice(0, 7)}-01`).then(setRecords),
        fetchLedgerEntries(profile.id, 100).then(setLedger),
        fetchGameAttempts(profile.id, today).then(setGames),
        fetchChallengeSubmission(profile.id, today).then(setChallenge),
        fetchStrictStreak(profile.id).then(setStreakData),
        fetchAnnouncements().then(setAnnouncements),
        fetchActiveFcxExperience().then(setFcxExperience),
        fetchLatestWeeklyQuizRankings(undefined, 'cadet').then(setQuizPodium),
        fetchAwards(undefined, today.slice(0, 7)).then((awards) => setMonthlyHonors(awards.slice(0, 10))),
      ]);
      hasLoadedRef.current = true;
    })().catch((error) => {
      console.error('Dashboard load error:', error);
    });

    const shared = request.finally(() => {
      if (loadRequestRef.current === shared) loadRequestRef.current = null;
    });
    loadRequestRef.current = shared;
    return shared;
  }, [profile, today]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    if (!profile?.id) return;
    const refreshWhenVisible = () => {
      if (document.visibilityState !== 'visible' || document.body.dataset.fullCircleArenaLive === 'true') return;
      const now = Date.now();
      if (now - lastForegroundRefreshRef.current < 20_000) return;
      lastForegroundRefreshRef.current = now;
      void load();
    };
    const interval = window.setInterval(refreshWhenVisible, 120_000);
    window.addEventListener('focus', refreshWhenVisible);
    window.addEventListener('full-circle-arena-idle', refreshWhenVisible);
    window.addEventListener('online', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshWhenVisible);
      window.removeEventListener('full-circle-arena-idle', refreshWhenVisible);
      window.removeEventListener('online', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [load, profile?.id]);

  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    let refreshTimer: number | null = null;

    const refreshInteractions = () => {
      if (document.visibilityState !== 'visible' || document.body.dataset.fullCircleArenaLive === 'true') return;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        void Promise.allSettled([
          quotes.length ? fetchDailyQuoteReactions(quotes, profile.id) : Promise.resolve({}),
          narrative?.verse_of_day ? fetchDailyVerseReactions([narrative.narrative_date], profile.id) : Promise.resolve({}),
        ]).then(([quoteResult, verseResult]) => {
          if (cancelled) return;
          if (quoteResult.status === 'fulfilled') setQuoteReactions(quoteResult.value as Record<string, QuoteReactionState>);
          if (verseResult.status === 'fulfilled') setVerseReactions(verseResult.value as Record<string, QuoteReactionState>);
        });
      }, 120);
    };

    const channel = supabase.channel(`dashboard_interactions_${profile.id}`);
    const quoteDates = quotes.map(quote => quote.record_date);
    const verseDates = narrative?.narrative_date ? [narrative.narrative_date] : [];
    subscribeToScopedChanges(channel, 'daily_quote_reactions', 'quote_record_date', quoteDates, refreshInteractions);
    subscribeToScopedChanges(channel, 'daily_quote_comments', 'quote_record_date', quoteDates, refreshInteractions);
    subscribeToScopedChanges(channel, 'daily_verse_reactions', 'narrative_date', verseDates, refreshInteractions);
    subscribeToScopedChanges(channel, 'daily_verse_comments', 'narrative_date', verseDates, refreshInteractions);
    channel.subscribe();

    return () => {
      cancelled = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      void supabase.removeChannel(channel);
    };
  }, [narrative, profile?.id, quotes]);

  const quoteSlides: DashboardHeroSlide[] = quotes.map((quote, quoteIndex) => ({
    id: `quote-${quote.user_id}-${quote.record_date}`,
    kind: 'quote' as const,
    quote,
    featured: dayType !== 'weekday' && quoteIndex === 0,
  }));
  const standardHeroSlides: DashboardHeroSlide[] = [
    { id: 'welcome', kind: 'welcome' },
    ...getAnnouncementVideos(announcements).map(({id,video}) => ({id: `video-${id}-${video.embedUrl}`, kind: 'video' as const, video})),
    ...christmasFlyerSlides(),
    ...welcomeFlyerSlides(announcements),
    ...(championshipSlide?[{id:'intertent-current',kind:'custom' as const,content:championshipSlide,image:interTentWelcomeArtwork(panelImages.arena,panelImages.intertent_welcome),veilClassName:'intertent-welcome-veil'}]:[]),
    ...(quizPodium.length ? [{ id: `quiz-podium-cadets-${quizPodium[0].quiz_session_id}`, kind: 'quiz_podium' as const, rankings: quizPodium.slice(0, 3), division: 'Cadets' as const }] : []),
    ...(fcxExperience ? [{ id: `fcx-${fcxExperience.id}`, kind: 'fcx' as const, experience: fcxExperience }] : []),
    ...(monthlyHonors.length ? [{ id: `honors-${today.slice(0, 7)}`, kind: 'honors' as const, awards: monthlyHonors }] : []),
    ...(narrative?.verse_of_day ? [{ id: `verse-${narrative.narrative_date}`, kind: 'verse' as const, narrative }] : []),
    ...announcements.filter((announcement) =>
      !announcement.announcement_type?.startsWith('panel_image_')
      && !announcement.announcement_type?.startsWith('sound_')
      && announcement.announcement_type !== 'weekly_background'
      && announcement.announcement_type !== 'video'
      && !isWelcomeFlyerAnnouncement(announcement),
    ).map((announcement) => ({
      id: `announcement-${announcement.id}`,
      kind: 'announcement' as const,
      announcement,
    })),
  ];
  const quoteStartIndex = Math.min(3, standardHeroSlides.length);
  const heroSlides: DashboardHeroSlide[] = [
    ...standardHeroSlides.slice(0, quoteStartIndex),
    ...quoteSlides,
    ...standardHeroSlides.slice(quoteStartIndex),
  ];
  const heroSlideCount = heroSlides.length;
  const guideVerseSlideIndex = heroSlides.findIndex((slide) => slide.kind === 'verse');
  const guideQuoteSlideIndex = heroSlides.findIndex((slide) => slide.kind === 'quote' && slide.quote.user_id !== profile?.id);

  useEffect(() => {
    const followGuide = (event: Event) => {
      const detail = (event as CustomEvent<{ target: NewcomerGuidanceHeroTarget; paused: boolean }>).detail;
      setHeroGuidePaused(Boolean(detail?.paused));
      if (!detail?.target) return;
      const targetIndex = detail.target === 'welcome'
        ? 0
        : detail.target === 'verse'
          ? guideVerseSlideIndex
          : guideQuoteSlideIndex;
      if (targetIndex >= 0) setHeroIndex(targetIndex);
    };
    window.addEventListener(NEWCOMER_GUIDANCE_HERO_EVENT, followGuide);
    return () => window.removeEventListener(NEWCOMER_GUIDANCE_HERO_EVENT, followGuide);
  }, [guideQuoteSlideIndex, guideVerseSlideIndex]);

  useAutoAdvance(heroSlideCount > 1 && !heroPaused && !heroHeld && !heroDialogOpen && !heroGuidePaused, () => {
    setHeroIndex((index) => index + 1);
  });

  const monthPrefix = today.slice(0, 7);
  const volumeThisMonth = records.filter((r) => {
    return r.record_date.startsWith(monthPrefix) && r.streak_valid === true;
  }).length;
  const streak: StreakInfo = {
    current_streak: streakData?.current_streak ?? currentStreak,
    longest_streak: streakData?.longest_streak ?? 0,
    consecutive_inactive: streakData?.consecutive_inactive ?? 0,
    cumulative_inactive: streakData?.cumulative_inactive ?? 0,
    removal_state: getRemovalState(streakData?.consecutive_inactive ?? 0, streakData?.cumulative_inactive ?? 0),
    volume_this_month: volumeThisMonth,
  };
  const todayRecord = records.find((r) => r.record_date === today);
  const attendanceDone = todayRecord?.attendance_status === 'present';
  const attendanceReward = ledger.find((entry) => entry.source_type === 'attendance' && entry.source_reference === today && entry.amount > 0);
  const attendanceRewardLabel = (attendanceReward?.amount ?? morningCallRewardDenarii(today)).toLocaleString('en-US');
  const meditationReward = ledger.find((entry) => entry.source_type === 'meditation_reward' && entry.source_reference === today && entry.amount > 0);
  const attendanceNote = dayType === 'saturday'
    ? 'No attendance on Saturdays'
    : dayType === 'sunday'
      ? 'No attendance on Sundays'
      : todayRecord?.attendance_status === 'present'
        ? `${todayRecord.attendance_late ? 'Marked late · ' : ''}${attendanceReward ? `+${attendanceRewardLabel}D awarded` : 'Attendance confirmed'}`
        : todayRecord?.attendance_status === 'absent'
          ? 'Absent from morning call'
          : 'Waiting for sentry mark';
  const completedLevels = games.filter((g) => g.status === 'passed').length;
  const todayDenarii = ledger.filter((l) => l.created_at.startsWith(today)).reduce((s, l) => s + l.amount, 0);
  const recentLedger = ledger.slice(0, 5);
  return (
    <div className="space-y-5 animate-fade-in">
      <DashboardHeroSlideshow
        slides={heroSlides}
        profileName={profile?.display_name || 'Cadet'}
        dayType={dayType}
        todayDate={todayDate}
        tentHouseId={tentInfo.tent?.tent_house_id || null}
        currentUserId={profile?.id || null}
        count={heroSlideCount}
        index={heroIndex}
        panelImages={panelImages}
        quoteReactions={quoteReactions}
        verseReactions={verseReactions}
        reactingQuote={reactingQuote}
        reactingVerse={reactingVerse}
        onReactQuote={async (quote, reactionType) => {
          if (!profile) return;
          const key = `${quote.user_id}:${quote.record_date}`;
          const previousReactions = quoteReactions;
          const nextReacted = !quoteReactions[key]?.[reactionType]?.reacted;
          setReactingQuote(`${key}:${reactionType}`);
          setQuoteReactions((current) => updateReactionOptimistically(current, key, reactionType, nextReacted, {
            user_id: profile.id,
            display_name: profile.display_name,
            avatar_url: profile.avatar_url || null,
          }));
          try {
            await reactToDailyQuote(quote.user_id, quote.record_date, profile.id, reactionType, nextReacted);
            const reactions = await fetchDailyQuoteReactions(quotes, profile.id).catch(() => null);
            if (reactions) setQuoteReactions(reactions as Record<string, QuoteReactionState>);
          } catch (e: any) {
            setQuoteReactions(previousReactions);
            alert(e.message || 'Could not react to quote.');
            throw e;
          } finally {
            setReactingQuote(null);
          }
        }}
        onReactVerse={async (narrativeDate, reactionType) => {
          if (!profile) return;
          const previousReactions = verseReactions;
          const nextReacted = !verseReactions[narrativeDate]?.[reactionType]?.reacted;
          setReactingVerse(`${narrativeDate}:${reactionType}`);
          setVerseReactions((current) => updateReactionOptimistically(current, narrativeDate, reactionType, nextReacted, {
            user_id: profile.id,
            display_name: profile.display_name,
            avatar_url: profile.avatar_url || null,
          }));
          try {
            await reactToDailyVerse(narrativeDate, profile.id, reactionType);
            const reactions = await fetchDailyVerseReactions([narrativeDate], profile.id).catch(() => null);
            if (reactions) setVerseReactions(reactions as Record<string, QuoteReactionState>);
          } catch (e: any) {
            setVerseReactions(previousReactions);
            alert(e.message || 'Could not react to verse.');
            throw e;
          } finally {
            setReactingVerse(null);
          }
        }}
        onPrev={() => setHeroIndex((idx) => idx - 1)}
        onNext={() => setHeroIndex((idx) => idx + 1)}
        onCommentOpenChange={setHeroPaused}
        onHoldChange={setHeroHeld}
        onDialogOpenChange={setHeroDialogOpen}
      />

        <div data-artwork-theme={(panelImages.reading)?.url ? 'night' : undefined} className="card relative overflow-hidden p-4 card-hover">
          <PanelImageBackdrop image={panelImages.reading} />
          <div className="relative">
            <SectionHeader title="Today's Reading" />
            {narrative ? (
              <button onClick={() => onNavigate('narrative')} className="text-left w-full">
                <h4 className="font-display font-medium text-ink">{narrative.title}</h4>
                <p className="text-sm text-stone mt-1">{narrative.scripture_reference} · {narrative.theme}</p>
                <p className="preserve-paragraphs text-sm text-ink mt-2 line-clamp-3 opacity-80">{narrative.main_text.slice(0, 200)}…</p>
                <span className="text-xs text-brass mt-2 inline-block font-medium">Read & meditate →</span>
              </button>
            ) : (
              <EmptyState icon={BookOpen} title="No reading yet" message="Today's narrative hasn't been published. Check back soon." />
            )}
          </div>
        </div>

      <ResidentVideoWidget announcements={announcements} fallbackArtwork={panelImages.video?.url || panelImages.announcement?.url || panelImages.welcome?.url} />

      <RecentAwardsPanel onOpen={() => onNavigate('awards')} />

      {/* Stats grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard icon={Flame} label="Current Streak" value={`${streak.current_streak}`} sublabel={`Best: ${streak.longest_streak}`} color="#B8553E" />
        <StatCard icon={Coins} label="Denarii" value={formatDenarii(denariiTotal)} sublabel={`+${todayDenarii} today`} color="#C9A227" />
        <StatCard icon={Calendar} label="Valid Days" value={streak.volume_this_month} sublabel="This month" color="#6B8E5A" />
        <StatCard icon={Gamepad2} label="Levels Done" value={`${completedLevels}/${DAILY_GAME_LEVELS}`} sublabel="Today" color="#C9A227" />
      </div>

      {/* Today's status bar */}
      <div data-artwork-theme={(panelImages.progress)?.url ? 'night' : undefined} className="card relative overflow-hidden p-4">
        <PanelImageBackdrop image={panelImages.progress} />
        <div className="relative">
          <SectionHeader title="Today's Progress" subtitle="Earn a streak through meditation or one game level before 9 PM, or 3 insights totaling 100 words before midnight (local time)." />
          <div className="space-y-2">
            <TodayCheckItem
              icon={Sunrise}
              label={`Morning call attendance (+${attendanceRewardLabel}D)`}
              done={attendanceDone}
              n_a={dayType !== 'weekday'}
              note={attendanceNote}
            />
            <TodayCheckItem
              icon={Moon}
              label={`Meditation submitted (+${MEDITATION_REWARD_DENARII}D, before 9 PM local time)`}
              done={todayRecord?.meditation_submitted === true}
              n_a={dayType === 'sunday'}
              note={dayType === 'sunday' ? 'No meditation on Sundays' : meditationReward ? `+${meditationReward.amount}D awarded` : undefined}
              onClick={() => onNavigate('narrative')}
            />
            <TodayCheckItem
              icon={FileQuestion}
              label="Saturday quiz submitted"
              done={todayRecord?.quiz_attempt_id !== null && !!todayRecord?.quiz_attempt_id}
              n_a={dayType !== 'saturday'}
              note={dayType !== 'saturday' ? 'Quiz is only on Saturdays' : undefined}
              onClick={() => onNavigate('quiz')}
            />
            <TodayCheckItem
              icon={Gamepad2}
              label="Daily Trivia: pass at least one level before 9 PM local time"
              done={completedLevels > 0}
              n_a={false}
              note={`${completedLevels} of ${DAILY_GAME_LEVELS} levels cleared`}
              onClick={() => onNavigate('game')}
            />
            <TodayCheckItem
              icon={Target}
              label="Challenge proof submitted"
              done={!!challenge}
              n_a={!narrative?.challenge_active}
              note={!narrative?.challenge_active ? 'No active challenge today' : undefined}
              onClick={() => onNavigate('narrative')}
            />
          </div>
        </div>
      </div>

      {/* Two-column: narrative preview + recent activity */}
      <div className="grid md:grid-cols-2 gap-4">
        <button type="button" onClick={() => onNavigate('bible')} className="card card-hover flex min-h-32 flex-col items-start gap-2 p-4 text-left">
          <BookOpen size={20} className="text-brass" />
          <span className="font-display text-lg font-bold text-ink">Bible</span>
          <span className="text-sm text-stone">Browse all books and chapters</span>
        </button>

        <div data-artwork-theme={(panelImages.recent_denarii)?.url ? 'night' : undefined} className="card relative overflow-hidden p-4">
          <PanelImageBackdrop image={panelImages.recent_denarii} />
          <div className="relative">
          <SectionHeader title="Recent Denarii" subtitle={`${formatDenarii(denariiTotal)} total`} />
          {recentLedger.length > 0 ? (
            <div className="space-y-2">
              {recentLedger.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <SealBullet className="text-brass flex-shrink-0" />
                    <span className="text-ink truncate">{entry.description || entry.source_type.replace(/_/g, ' ')}</span>
                  </div>
                  <span className={cn('font-medium flex-shrink-0', entry.amount > 0 ? 'text-moss' : 'text-roman')}>
                    {entry.amount > 0 ? '+' : ''}{entry.amount}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={TrendingUp} title="No denarii yet" message="Play Daily Trivia or take the Saturday quiz to start earning." />
          )}
          </div>
        </div>
      </div>

      {/* Quick links */}
      <div data-artwork-theme={(panelImages.quick_links)?.url ? 'night' : undefined} className="relative overflow-hidden rounded-2xl">
        <PanelImageBackdrop image={panelImages.quick_links} />
        <div className="relative grid grid-cols-2 gap-3 md:grid-cols-4">
          <QuickLink icon={BookOpen} label="Read Today" badge={notificationBadges.narrative || 0} onClick={() => onNavigate('narrative')} />
          <QuickLink icon={Gamepad2} label="Daily Games" badge={(notificationBadges.game || 0) + (notificationBadges.arena || 0)} onClick={() => onNavigate('games')} />
          <QuickLink icon={TentIcon} label="My Tent" badge={notificationBadges.tent || 0} onClick={() => onNavigate('tent')} />
          <QuickLink icon={Award} label="Awards Hub" badge={notificationBadges.awards || 0} onClick={() => onNavigate('awards')} />
          <QuickLink icon={Flame} label="My Streak" badge={notificationBadges.streak || 0} onClick={() => onNavigate('streak')} />
          <QuickLink icon={ShoppingBag} label="Market" badge={notificationBadges.store || 0} onClick={() => onNavigate('store')} />
          <QuickLink icon={FileQuestion} label="Quiz" badge={notificationBadges.quiz || 0} onClick={() => onNavigate('quiz')} />
          <QuickLink icon={Trophy} label="Leaderboard" badge={notificationBadges.leaderboard || 0} onClick={() => onNavigate('leaderboard')} />
          <QuickLink icon={Contact} label="My Profile" onClick={() => openProfileCv(profile?.id)} />
        </div>
      </div>
    </div>
  );
}

export function createWelcomeFlyerSlide(id: string, src: string, alt: string): DashboardHeroSlide {
  return {
    id,
    kind: 'custom',
    blurredArtwork: src,
    content: (
      <div className="flex w-full justify-center">
        <a href={src} target="_blank" rel="noopener noreferrer" aria-label={`Open full-size ${alt}`}>
          <img src={src} alt={alt} className="block max-w-full rounded-xl object-contain" style={{ maxHeight: 'calc(66.666svh - 5rem)', width: 'auto', height: 'auto' }} />
        </a>
      </div>
    ),
  };
}

export function welcomeFlyerSlides(announcements: ScheduledAnnouncement[]): DashboardHeroSlide[] {
  return announcements.flatMap(announcement => {
    const flyer = parseWelcomeFlyer(announcement);
    return flyer ? [createWelcomeFlyerSlide(`flyer-${announcement.id}`, flyer.imageUrl, flyer.alt)] : [];
  });
}

export function christmasFlyerSlides(now = Date.now()): DashboardHeroSlide[] {
  // Four Christmas calendar days (25–28 December), Africa/Douala.
  if (now < Date.parse('2026-12-25T00:00:00+01:00') || now >= Date.parse('2026-12-29T00:00:00+01:00')) return [];
  const src = publicAsset('christmas-2026-flyer.webp');
  return [createWelcomeFlyerSlide('christmas-2026-flyer', src, 'Christmas — The Leader’s Version. The King came to serve. Mark 10:45.')];
}

export function DashboardHeroSlideshow({ slides, profileName, dayType, todayDate, tentHouseId, currentUserId, count, index, panelImages, quoteReactions, verseReactions, reactingQuote, reactingVerse, onReactQuote, onReactVerse, onPrev, onNext, onCommentOpenChange, onHoldChange, onDialogOpenChange }: {
  slides: DashboardHeroSlide[];
  profileName: string;
  dayType: string;
  todayDate: Date;
  tentHouseId: string | null;
  currentUserId: string | null;
  count: number;
  index: number;
  panelImages: Record<string, PanelImageSetting>;
  quoteReactions: Record<string, QuoteReactionState>;
  verseReactions: Record<string, QuoteReactionState>;
  reactingQuote: string | null;
  reactingVerse: string | null;
  onReactQuote: (quote: DailyQuoteFeedItem, reactionType: string) => void;
  onReactVerse: (narrativeDate: string, reactionType: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onCommentOpenChange: (open: boolean) => void;
  onHoldChange: (held: boolean) => void;
  onDialogOpenChange: (open: boolean) => void;
}) {
  const isWeekend = dayType === 'saturday' || dayType === 'sunday';
  const welcomeScriptures = [
    'Let all that you do be done in love.',
    'Commit your work to the Lord, and your plans will be established.',
    'Be strong and courageous; the Lord goes with you.',
    'Let the word of Christ dwell in you richly.',
    'Walk by faith, not by sight.',
  ];
  const dateLabel = todayDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const dayLabel = dayType === 'saturday' ? 'Quiz Day' : dayType === 'sunday' ? 'Day of Rest' : 'Reading Day';
  const visibleSlides = count > 1 ? [...slides, slides[0]] : slides;
  const [displayIndex, setDisplayIndex] = useState(index % Math.max(count, 1));
  const [withTransition, setWithTransition] = useState(true);
  const [scriptureIndex, setScriptureIndex] = useState(0);
  const [conversationOpen, setConversationOpen] = useState(false);
  const [dialogSlideKey, setDialogSlideKey] = useState<string | null>(null);
  const handleDialogChange = (key: string, open: boolean) => {
    setDialogSlideKey(open ? key : null);
    onDialogOpenChange(open);
  };
  useEffect(() => {
    if (dialogSlideKey && !slides.some((slide) => `${slide.id}-original` === dialogSlideKey)
      && !(count > 1 && `${slides[0]?.id}-loop` === dialogSlideKey)) {
      setDialogSlideKey(null);
      onDialogOpenChange(false);
    }
  }, [count, dialogSlideKey, onDialogOpenChange, slides]);
  useEffect(() => {
    const displayed = visibleSlides[displayIndex];
    const displayedKey = displayed && `${displayed.id}-${displayIndex < count ? 'original' : 'loop'}`;
    if (dialogSlideKey?.startsWith('video-') && dialogSlideKey !== displayedKey) {
      setDialogSlideKey(null);
      onDialogOpenChange(false);
    }
  }, [count, dialogSlideKey, displayIndex, onDialogOpenChange, visibleSlides]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const counterIndex = count > 0 ? ((displayIndex % count) + count) % count : 0;
  const panelMaxHeight = conversationOpen
    ? 'min(70svh, calc(100dvh - 7rem))'
    : '66.666svh';

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.changedTouches[0];
    if (touch) {
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      onHoldChange(true);
    }
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    onHoldChange(false);
    const touch = event.changedTouches[0];
    if (!start || !touch || count <= 1 || conversationOpen || dialogSlideKey) return;

    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 44 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) return;
    if (deltaX < 0) onNext();
    else onPrev();
    announceNewcomerGuidanceAction('welcome_swiped');
  };

  useEffect(() => {
    const interval = window.setInterval(() => {
      setScriptureIndex((current) => (current + 1) % welcomeScriptures.length);
    }, 4200);
    return () => window.clearInterval(interval);
  }, [welcomeScriptures.length]);

  useEffect(() => {
    if (count <= 0) return;
    setConversationOpen(false);
    onCommentOpenChange(false);
    setWithTransition(true);
    const wrapped = ((index % count) + count) % count;
    setDisplayIndex(count > 1 && index > 0 && wrapped === 0 ? count : wrapped);
  }, [count, index, onCommentOpenChange]);

  return (
    <div
      data-guide="welcome-carousel"
      className="card relative max-h-[66.666svh] overflow-hidden transition-[height,max-height] duration-300 animate-slide-up"
      style={{ maxHeight: panelMaxHeight, height: conversationOpen ? panelMaxHeight : undefined }}
    >
      <div
        className={cn('flex max-h-[66.666svh] min-h-[220px] sm:min-h-[190px]', withTransition && 'transition-transform duration-700 ease-out')}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { touchStartRef.current = null; onHoldChange(false); }}
        style={{ transform: `translateX(-${displayIndex * 100}%)`, touchAction: 'pan-y', maxHeight: panelMaxHeight, height: conversationOpen ? panelMaxHeight : undefined }}
        onTransitionEnd={() => {
          if (count > 1 && displayIndex === count) {
            setWithTransition(false);
            setDisplayIndex(0);
            window.setTimeout(() => setWithTransition(true), 30);
          }
        }}
      >
        {visibleSlides.map((slide, slideIndex) => {
          const logicalSlideIndex = count > 0 ? slideIndex % count : 0;
          const previousSlideIndex = count > 0 ? (counterIndex - 1 + count) % count : 0;
          const nextSlideIndex = count > 0 ? (counterIndex + 1) % count : 0;
          const isLogicalActiveSlide = logicalSlideIndex === counterIndex;
          const isDisplayedSlide = displayIndex === slideIndex;
          const isNearbySlide = count <= 3
            || logicalSlideIndex === previousSlideIndex
            || isLogicalActiveSlide
            || logicalSlideIndex === nextSlideIndex;
          const slideKey = `${slide.id}-${slideIndex < count ? 'original' : 'loop'}`;
          if (!isNearbySlide && dialogSlideKey !== slideKey) {
            return (
              <div
                key={slideKey}
                aria-hidden="true"
                className="min-w-full"
              />
            );
          }
          const announcementTitle = slide.kind === 'announcement' && slide.announcement.announcement_type
            ? slide.announcement.announcement_type === 'midday_reminder' ? 'Week-day reminder' : slide.announcement.announcement_type.replace(/_/g, ' ')
            : 'Announcement';
          const isReminder = slide.kind === 'announcement'
            && REMINDER_ANNOUNCEMENT_TYPES.has(slide.announcement.announcement_type);
          const slideImage = slideHasBlurredArtwork(slide) ? undefined : slide.kind === 'welcome'
            ? panelImages.welcome || STARTUP_WELCOME_ARTWORK
            : slide.kind === 'custom'
              ? slide.image
            : slide.kind === 'announcement'
              ? slide.announcement.announcement_type === 'birthday'
                ? panelImages.announcement
                : panelImages[slide.announcement.announcement_type] || panelImages.announcement
              : slide.kind === 'quiz_podium'
                ? panelImages.quiz || panelImages.weekly_quiz_reminder
              : panelImages[slide.kind];

          return (
            <div data-artwork-theme={slide.kind === 'announcement' && slide.announcement.announcement_type === 'midday_reminder' ? 'day' : (slideHasBlurredArtwork(slide) || (slide.kind !== 'quote' && slideImage?.url)) ? 'night' : undefined}
              key={slideKey}
              data-guide-slide-active={displayIndex === slideIndex ? 'true' : 'false'}
              data-guide-slide-kind={slide.kind === 'quote' && slide.quote.user_id !== currentUserId ? 'other_quote' : slide.kind}
              className="relative max-h-[66.666svh] min-h-[220px] min-w-full overflow-x-hidden overflow-y-auto p-4 pb-16 sm:min-h-[190px] sm:p-5 sm:pb-16"
              style={{ maxHeight: panelMaxHeight, height: conversationOpen ? panelMaxHeight : undefined }}
            >
              {slide.kind === 'video' && <VideoArtworkBackdrop video={slide.video} fallbackArtwork={panelImages.video?.url || panelImages.announcement?.url || panelImages.welcome?.url} eager={isDisplayedSlide} />}
              {slide.kind === 'custom' && slide.blurredArtwork && <BlurredArtworkBackdrop artwork={slide.blurredArtwork} eager={isDisplayedSlide} />}
              {slideImage && (
                <PanelImageBackdrop
                  image={slideImage}
                  opacityOverride={100}
                  veilClassName={slide.kind === 'custom' ? slide.veilClassName || 'welcome-slide-veil' : slide.kind === 'quote' ? 'quote-picture-veil' : slide.kind === 'fcx' ? 'fcx-slide-veil' : slide.kind === 'quiz_podium' ? 'quiz-podium-slide-veil' : isReminder ? 'reminder-picture-veil' : slide.kind === 'welcome' ? 'welcome-first-slide-veil' : 'welcome-slide-veil'}
                  modeFilter={false}
                  textGradient={false}
                  simple={slide.kind === 'quote' || slide.kind === 'fcx' || isReminder}
                  eager={isDisplayedSlide}
                />
              )}
              <div className={cn('relative flex items-start justify-between gap-3', conversationOpen && 'h-full')}>
                <div className={cn('min-w-0', conversationOpen && 'h-full', (slide.kind === 'custom' || slide.kind === 'video' || slide.kind === 'honors' || slide.kind === 'quiz_podium' || slide.kind === 'quote' || slide.kind === 'announcement') && 'w-full')}>
                  {slide.kind === 'custom' && slide.content}
                  {slide.kind === 'video' && (
                    <div className="space-y-2">
                      <p className="eyebrow flex items-center gap-1.5"><Megaphone size={14} /> Instructor video</p>
                      <AnnouncementVideoPlayer video={slide.video} compact
                        playing={isDisplayedSlide && dialogSlideKey === slideKey}
                        onPlayingChange={(playing) => handleDialogChange(slideKey, playing)} />
                    </div>
                  )}

                  {slide.kind === 'welcome' && (
                    <>
                      <p className="eyebrow mb-1">{dayLabel}</p>
                      <h2 className="font-display text-2xl font-semibold text-ink">
                        Welcome, <span className="text-[#FFD84D]">{profileName}</span>
                      </h2>
                      <p className="text-sm text-stone mt-1">{dateLabel}</p>
                    </>
                  )}

                  {slide.kind === 'fcx' && (
                    <FcxExperienceSlide
                      experience={slide.experience}
                      active={displayIndex === slideIndex}
                      onCheckoutOpenChange={(open) => handleDialogChange(slideKey, open)}
                    />
                  )}

                  {slide.kind === 'quiz_podium' && (
                    <div className="w-full max-w-2xl">
                      <div className="mb-3 flex items-center gap-2">
                        <Trophy size={18} className="text-gold" />
                        <div>
                          <p className="eyebrow text-gold">Weekly Quiz</p>
                          <h2 className="font-display text-xl font-black text-ink">This Week&apos;s {slide.division} Top Three</h2>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 sm:gap-3">
                        {slide.rankings.map((ranking) => (
                          <div key={ranking.user_id} className="flex min-w-0 flex-col items-center rounded-lg border border-white/25 bg-surface/65 px-2 py-2.5 text-center shadow-sm backdrop-blur-md">
                            <span className="mb-1 text-[10px] font-black uppercase text-gold">No. {ranking.placement}</span>
                            <span className="relative flex h-10 w-10 items-center justify-center overflow-visible rounded-full border-2 border-gold/60 bg-navy text-xs font-black text-gold sm:h-12 sm:w-12">
                              <UserAvatar userId={ranking.user_id} name={ranking.display_name} avatarUrl={ranking.avatar_url} className="h-full w-full" />

                              <CurrentUserAvatarMarker isCurrentUser={ranking.user_id === currentUserId} compact />
                            </span>
                            <p className="mt-1.5 w-full truncate text-xs font-black text-ink">{ranking.display_name}</p>
                            <p className="text-[10px] font-bold tabular-nums text-stone">{ranking.correct_count}/{ranking.question_count}</p>
                          </div>
                        ))}
                      </div>
                      <QuizResponders
                        sessionId={slide.rankings[0]?.quiz_session_id}
                        variant="podium"
                        competitorRole={slide.division === 'Cadets' ? 'cadet' : 'sentry'}
                        active={displayIndex === slideIndex}
                      />
                    </div>
                  )}

                  {slide.kind === 'honors' && (
                    <div className="w-full max-w-2xl">
                      <div className="mb-3 flex items-center gap-2">
                        <Award size={17} className="text-brass" />
                        <div>
                          <p className="eyebrow">Full Circle</p>
                          <h2 className="font-display text-xl font-black text-ink">Monthly Honors</h2>
                        </div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {slide.awards.slice(0, 6).map((award) => {
                          const recipient = award.profiles;
                          const tent = award.target_tent || award.recipient_tent;
                          const name = recipient?.display_name || tent?.name || 'Camp honor';
                          return (
                            <div key={award.id} className="flex min-w-0 items-center gap-2.5 rounded-lg border border-white/20 bg-surface/55 px-2.5 py-2 backdrop-blur-sm">
                              <span className="relative flex h-8 w-8 shrink-0 items-center justify-center">
                                {recipient ? (
                                  <UserAvatar userId={award.user_id} name={recipient.display_name} avatarUrl={recipient.avatar_url} className="h-full w-full border border-brass/45" />
                                ) : award.target_tent?.profile_image_url ? (
                                  <img src={award.target_tent.profile_image_url} alt={name} className="h-full w-full rounded-full border border-brass/45 object-cover" />
                                ) : (
                                  <span className="flex h-full w-full items-center justify-center rounded-full border border-brass/45 bg-brass-soft"><Trophy size={15} className="text-brass" /></span>
                                )}

                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-black text-ink">{name}</p>
                                <p className="truncate text-[10px] font-semibold text-brass"><VallumText text={award.title} size={10} /></p>
                              </div>
                              {tent?.tent_house_id && <TentHouseSymbol houseId={tent.tent_house_id} size={20} />}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {slide.kind === 'verse' && (
                    <div className="max-w-2xl rounded-2xl border border-white/18 bg-surface/62 p-4 shadow-[0_18px_50px_rgba(7,24,43,0.16)] backdrop-blur-2xl ring-1 ring-black/5">
                      <p className="eyebrow mb-1 flex items-center gap-1.5"><BookOpen size={14} /> Verse of the Day</p>
                      <p className={cn('font-display text-ink leading-snug', (slide.narrative.verse_of_day || '').length > 220 ? 'text-base' : (slide.narrative.verse_of_day || '').length > 120 ? 'text-lg' : 'text-2xl')}>"{slide.narrative.verse_of_day}"</p>
                      <p className="text-sm text-stone mt-3">{slide.narrative.scripture_reference || slide.narrative.title}</p>
                      <QuoteReactions
                        state={verseReactions[slide.narrative.narrative_date]}
                        disabled={!!reactingVerse?.startsWith(`${slide.narrative.narrative_date}:`)}
                        onReact={(reactionType) => onReactVerse(slide.narrative.narrative_date, reactionType)}
                        guideScope="welcome-daily-verse"
                        quoteUserId={currentUserId || undefined}
                        quoteRecordDate={slide.narrative.narrative_date}
                        currentUserId={currentUserId || undefined}
                        fetchComments={fetchVerseCommentsForWelcome}
                        loadCommentPreview={isDisplayedSlide}
                        scrollableCommentPreview
                        onComment={async (body, mentions) => {
                          if (!currentUserId) throw new Error('Sign in to comment.');
                          await commentOnDailyVerse(slide.narrative.narrative_date, currentUserId, body, null, mentions);
                        }}
                        onReply={(body, parent, mentions)=>currentUserId ? commentOnDailyVerse(slide.narrative.narrative_date,currentUserId,body,parent,mentions) : Promise.reject(new Error('Sign in to reply.'))}
                        onDeleteComment={deleteDailyVerseComment}
                        onEditComment={(commentId, body) => editDailyVerseComment(commentId, body)}
                        onCommentOpenChange={(open) => { setConversationOpen(open); onCommentOpenChange(open); }}
                        previewLimit={1}
                      />
                    </div>
                  )}

                  {slide.kind === 'announcement' && (
                    <>
                      <p className="eyebrow mb-1 flex items-center gap-1.5"><Megaphone size={14} /> {announcementTitle}</p>
                      {slide.announcement.announcement_type === 'birthday' && (
                        <div className="mb-3 flex items-center gap-3">
                          <UserAvatar userId={slide.announcement.metadata?.user_id} name={slide.announcement.metadata?.display_name || 'Birthday celebrant'} avatarUrl={slide.announcement.metadata?.avatar_url} className="h-14 w-14 rounded-2xl border border-brass/45 shadow-sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-ink">{slide.announcement.metadata?.display_name || 'Birthday celebrant'}</p>
                            <p className="text-xs text-stone">Birthday celebration</p>
                          </div>
                        </div>
                      )}
                      <h2 className="font-display text-2xl font-semibold text-ink leading-snug">Hey Everyone</h2>
                      <p className={cn('mt-2 max-h-32 max-w-2xl overflow-y-auto whitespace-pre-wrap leading-relaxed text-stone', slide.announcement.content.length > 320 ? 'text-xs' : 'text-sm')}>{slide.announcement.content}</p>
                      {slide.announcement.announcement_type === 'daily_game_reminder' && <GamePoints limit={3} className="mt-3" />}
                      {slide.announcement.announcement_type === 'weekly_quiz_reminder' && (
                        <QuizResponders
                          variant="slide"
                          active={displayIndex === slideIndex}
                        />
                      )}
                      <p className="text-[10px] text-stone-dim mt-2">
                        Posted {new Date(slide.announcement.publish_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </p>
                      {slide.announcement.announcement_type === 'birthday' && (
                        <BirthdayReactions
                          announcement={slide.announcement}
                          active={displayIndex === slideIndex}
                          onOpenChange={(open) => { setConversationOpen(open); onCommentOpenChange(open); }}
                          onMessageOpenChange={onCommentOpenChange}
                        />
                      )}
                    </>
                  )}

                  {slide.kind === 'quote' && (
                    <div className={cn('quote-glass-panel relative w-full max-w-2xl rounded-2xl p-4 ring-1 ring-black/5', conversationOpen && 'quote-glass-panel-conversation')}>
                      {!conversationOpen && (
                        <>
                          <PanelImageBackdrop
                            image={slideImage}
                            className="quote-glass-artwork"
                            opacityOverride={100}
                            veilClassName=""
                            modeFilter={false}
                            textGradient={false}
                            simple
                            imageClassName="quote-glass-image"
                            eager={isDisplayedSlide}
                          />
                          <div className="panel-veil-layer quote-glass-tint pointer-events-none absolute" aria-hidden="true" />
                        </>
                      )}
                      <div className="quote-glass-content relative">
                        <div className="mb-1 flex items-start justify-between gap-3">
                          <p className="eyebrow flex items-center gap-1.5"><Quote size={14} /> {isWeekend ? (slide.featured ? 'Quote of the Week' : 'Weekly Quote Highlight') : 'Quotes From Daily Meditations'}</p>
                          <div className="flex shrink-0 items-start gap-2">
                            {isWeekend && (
                              <time dateTime={slide.quote.record_date} className="pt-0.5 text-[9px] font-semibold tabular-nums text-stone/55">
                                {formatNumericDate(slide.quote.record_date)}
                              </time>
                            )}
                            {slide.quote.tent_house_id && (
                              <TentHouseSymbol houseId={slide.quote.tent_house_id} size={34} className="-mt-1" />
                            )}
                          </div>
                        </div>
                        <p className={cn('mt-3 font-display font-semibold italic text-ink leading-snug', slide.quote.daily_quote.length > 220 ? 'text-[13px]' : slide.quote.daily_quote.length > 120 ? 'text-[15px]' : 'text-[19px]')}>&ldquo;{slide.quote.daily_quote}&rdquo;<QuoteMeditationButton quote={slide.quote} image={panelImages.meditation} onOpenChange={(open) => handleDialogChange(slideKey, open)} /><QuoteReleaseTime quote={slide.quote} /></p>
                        <QuoteAuthorStats quote={slide.quote} currentUserId={currentUserId} onMessageOpenChange={onCommentOpenChange} />
                        <QuoteReactions
                          state={quoteReactions[`${slide.quote.user_id}:${slide.quote.record_date}`]}
                          disabled={!!reactingQuote?.startsWith(`${slide.quote.user_id}:${slide.quote.record_date}:`)}
                          onReact={(reactionType) => onReactQuote(slide.quote, reactionType)}
                          guideScope={slide.quote.user_id !== currentUserId ? 'welcome-other-quote' : undefined}
                          quoteUserId={slide.quote.user_id}
                          quoteRecordDate={slide.quote.record_date}
                          currentUserId={currentUserId || undefined}
                          fetchComments={fetchDailyQuoteComments}
                          loadCommentPreview={isDisplayedSlide}
                          scrollableCommentPreview
                          onComment={(body, mentions) => currentUserId
                            ? commentOnDailyQuote(slide.quote.user_id, slide.quote.record_date, currentUserId, body, null, mentions)
                            : Promise.reject(new Error('Sign in to comment.'))}
                          onReply={(body, parentCommentId, mentionedUserIds) => currentUserId
                            ? commentOnDailyQuote(slide.quote.user_id, slide.quote.record_date, currentUserId, body, parentCommentId, mentionedUserIds)
                            : Promise.reject(new Error('Sign in to reply.'))}
                          onEditComment={(commentId, body) => editDailyQuoteComment(commentId, body)}
                          onDeleteComment={deleteDailyQuoteComment}
                          onCommentOpenChange={(open) => { setConversationOpen(open); onCommentOpenChange(open); }}
                          onMessageOpenChange={onCommentOpenChange}
                          previewLimit={1}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {slide.kind === 'welcome' && tentHouseId && (
                  <div className="welcome-house-glass rounded-full px-1.5 py-1 shadow-sm">
                    <TentHouseBadge houseId={tentHouseId} size="sm" />
                  </div>
                )}
              </div>
              {slide.kind === 'welcome' && (
                <p key={scriptureIndex} className="welcome-blessing-text pointer-events-none absolute bottom-12 right-5 z-10 max-w-[70%] truncate text-right text-[10px] font-semibold text-peri/45 animate-fade-in">
                  {welcomeScriptures[scriptureIndex]}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div data-artwork-theme={slideHasBlurredArtwork(visibleSlides[displayIndex]) ? 'night' : undefined} className="absolute left-5 right-5 bottom-4 flex items-center justify-between gap-3">
        <ScrollEdge position="bottom" className="text-brass flex-1" />
        {count > 1 && !conversationOpen && (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button onClick={() => { onPrev(); announceNewcomerGuidanceAction('welcome_swiped'); }} className="btn-ghost text-xs px-2 py-1">Prev</button>
            <span className="text-[10px] text-stone">{counterIndex + 1}/{count}</span>
            <button onClick={() => { onNext(); announceNewcomerGuidanceAction('welcome_swiped'); }} className="btn-ghost text-xs px-2 py-1">Next</button>
          </div>
        )}
      </div>
    </div>
  );
}

function TodayCheckItem({ icon: Icon, label, done, n_a, note, onClick }: {
  icon: typeof Flame; label: string; done: boolean; n_a?: boolean; note?: string; onClick?: () => void;
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-3 p-2.5 rounded-lg transition-colors',
        onClick && !n_a && 'cursor-pointer hover:bg-surface-2',
        n_a && 'opacity-40',
      )}
      onClick={onClick && !n_a ? onClick : undefined}
    >
      {n_a ? (
        <Circle size={18} className="text-stone-dim flex-shrink-0" />
      ) : done ? (
        <CheckCircle2 size={18} className="text-moss flex-shrink-0" />
      ) : (
        <Circle size={18} className="text-stone-dim flex-shrink-0" />
      )}
      <Icon size={16} className={cn('flex-shrink-0', done ? 'text-moss' : 'text-stone')} />
      <span className={cn('text-sm flex-1', done ? 'text-ink' : 'text-stone')}>{label}</span>
      {note && <span className="text-xs text-stone-dim">{note}</span>}
    </div>
  );
}

function QuickLink({ icon: Icon, label, badge = 0, onClick }: { icon: typeof Flame; label: string; badge?: number; onClick: () => void }) {
  return (
    <button onClick={onClick} className="card p-4 card-hover flex flex-col items-center gap-2 text-center relative">
      {badge > 0 && (
        <span className="notification-badge-ring absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full border-2 bg-coral p-0 text-[9px] font-bold leading-none text-white shadow-sm">
          {badge > 9 ? '9+' : badge}
        </span>
      )}
      <Icon size={24} className="text-brass" />
      <span className="text-sm font-medium text-ink">{label}</span>
    </button>
  );
}



