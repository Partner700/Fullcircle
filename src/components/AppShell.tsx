import { RegionSwitcher } from './RegionSwitcher';
import { type CSSProperties, type ElementType, type ReactNode, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { cn, formatPlayerNumber } from '../lib/utils';
import { DoveMark } from './Dove';
import { LogOut, Sun, Moon, Menu, PhoneCall, X, Volume2, VolumeX, UsersRound } from 'lucide-react';
import { fetchPanelImageSetting } from '../lib/queries';
import type { PanelImageSetting } from '../lib/types';
import { PanelImageBackdrop } from './PanelImageBackdrop';
import { isSoundscapeEnabled, isSoundscapePlaying, playInterfaceTone, setSoundscapeAudience, setSoundscapeEnabled, setSoundscapeMood, stopSoundscape, subscribeToSoundscape, type SoundMood } from '../lib/soundscape';
import { OPEN_APP_NAVIGATION_EVENT } from '../lib/newcomerGuidance';
import { openProfileCv } from '../lib/profileCv';
import { UserAvatar } from './UserAvatar';
import { requestAudioCall } from '../lib/audioCalls';
import { safeStorageGet, safeStorageSet } from '../lib/safeStorage';
import {
  persistContinuedScroll,
  persistContinuedTab,
  readContinuedScroll,
} from '../lib/appContinuity';
import { signalActiveQuizExitIntent } from '../lib/quizIntegrity';
import { APP_OVERLAY_BACK_EVENT, createAppBackLayers, sectionBackDestination, syncAppBackHistory, isAppBackEdge, appBackSwipeDirection } from '../lib/appBackNavigation';
import { AppBackLayersContext } from '../hooks/useAppBackLayer';

type Theme = 'night' | 'day';
const CONTINUITY_EXCLUDED_TABS = ['quiz'] as const;
// Browsers can skip History entries created before a real user interaction.
// Establish one trusted, same-document Home anchor per page load.
let activatedHomeGuard = false;
const SCROLL_CONTINUITY_EXCLUDED_TABS: readonly string[] = ['quiz', 'narrative', 'reading', 'bible'];

function tabUrl(tab: string) {
  const url = new URL(window.location.href);
  url.hash = `fc-tab=${encodeURIComponent(tab)}`;
  return url.toString();
}

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = safeStorageGet('local', 'fc-theme');
    if (saved === 'day' || saved === 'night') return saved;
    return document.documentElement.getAttribute('data-theme') === 'day' ? 'day' : 'night';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    safeStorageSet('local', 'fc-theme', theme);
  }, [theme]);

  const toggle = useCallback(() => setTheme((t) => (t === 'night' ? 'day' : 'night')), []);
  return [theme, toggle];
}

export function ThemeSettings() {
  const [theme, toggle] = useTheme();
  return (
    <section className="card flex items-center justify-between gap-3 p-4 sm:p-5">
      <div><h3 className="font-display font-bold text-ink">Appearance</h3><p className="text-xs text-stone">{theme === 'night' ? 'Night mode' : 'Day mode'}</p></div>
      <button type="button" onClick={toggle} className="btn-secondary shrink-0 text-sm" aria-label={theme === 'night' ? 'Switch to day mode' : 'Switch to night mode'}>
        {theme === 'night' ? <Sun size={16} /> : <Moon size={16} />}{theme === 'night' ? 'Day mode' : 'Night mode'}
      </button>
    </section>
  );
}

function SoundToggle() {
  const [enabled, setEnabled] = useState(() => isSoundscapeEnabled());
  const [playing, setPlaying] = useState(() => isSoundscapePlaying());
  useEffect(() => subscribeToSoundscape((state) => {
    setEnabled(state.enabled);
    setPlaying(state.playing);
  }), []);
  const toggle = async () => {
    const next = !enabled;
    await setSoundscapeEnabled(next);
    setEnabled(next);
  };
  return (
    <button
      onClick={toggle}
      className="inline-flex h-9 min-w-9 flex-shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-navy-3 px-2 text-peri-dim transition-all hover:border-border-bright hover:text-peri"
      title={enabled ? 'Turn sounds off' : 'Turn sounds on'}
      aria-label={enabled ? 'Turn sounds off' : 'Turn sounds on'}
      aria-pressed={enabled}
    >
      {enabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
      {enabled && (
        <span className={cn('sound-meter', playing && 'is-playing')} aria-hidden="true">
          <span /><span /><span /><span />
        </span>
      )}
    </button>
  );
}

function CallButton() {
  const { role } = useAuth();
  if (role !== 'instructor') return null;
  const label = 'Ring everyone';
  return (
    <button
      type="button"
      onClick={() => requestAudioCall('all')}
      className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-sage/35 bg-sage/10 text-sage transition-all hover:border-sage/60 hover:bg-sage/20"
      title={label}
      aria-label={label}
    >
      <PhoneCall size={16} />
    </button>
  );
}

interface NavItem {
  key: string;
  label: string;
  icon: ElementType;
  disabled?: boolean;
  title?: string;
}

interface ShellProps {
  children: ReactNode;
  navItems: NavItem[];
  activeKey: string;
  navActiveKey?: string;
  onNavigate: (key: string) => void;
  headerTitle: string;
  headerSubtitle?: string;
  rightHeader?: ReactNode;
  navBadges?: Record<string, number>;
  notificationHeader?: ReactNode;
  bottomNavItems?: NavItem[];
  fullChat?: boolean;
  onBackOverlay?: () => boolean;
  homeKey?: string;
}

export function AppShell({ children, navItems, activeKey, navActiveKey = activeKey, onNavigate, headerTitle, headerSubtitle, rightHeader, navBadges = {}, notificationHeader, bottomNavItems, fullChat = false, onBackOverlay, homeKey = 'dashboard' }: ShellProps) {
  const { profile, role, signOut, beginAccountSwitch } = useAuth();
  useTheme();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [weeklyBackground, setWeeklyBackground] = useState<PanelImageSetting | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const headerRef = useRef<HTMLElement>(null);
  const activeKeyRef = useRef(activeKey);
  const onNavigateRef = useRef(onNavigate);
  const [backLayers] = useState(createAppBackLayers);
  const routeRef = useRef({ activeKey, navActiveKey, homeKey, mobileNavOpen, onBackOverlay });
  routeRef.current = { activeKey, navActiveKey, homeKey, mobileNavOpen, onBackOverlay };
  activeKeyRef.current = activeKey;
  onNavigateRef.current = onNavigate;

  const signalQuizExitFor = useCallback((destination?: string) => {
    if (activeKeyRef.current === 'quiz' && destination !== 'quiz') signalActiveQuizExitIntent();
  }, []);

  const handleSignOut = useCallback(() => {
    signalQuizExitFor();
    void signOut();
  }, [signOut, signalQuizExitFor]);
  const handleSwitchAccount = () => { setMobileNavOpen(false); beginAccountSwitch(); };

  useEffect(() => {
    if (!profile?.id || !role) return;
    persistContinuedTab(profile.id, role, activeKey, CONTINUITY_EXCLUDED_TABS);
  }, [activeKey, profile?.id, role]);

  useEffect(() => {
    if (!profile?.id || !role || SCROLL_CONTINUITY_EXCLUDED_TABS.includes(activeKey)) return;
    const target = readContinuedScroll(profile.id, role, activeKey);
    if (target === null) return;

    let cancelled = false;
    let userInteracted = false;
    const stopRestoring = () => { userInteracted = true; };
    const restore = () => {
      if (cancelled || userInteracted) return;
      const maximum = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.min(target, maximum), left: 0, behavior: 'auto' });
    };
    const timers = [0, 80, 240, 600, 1200, 2200].map((delay) => window.setTimeout(restore, delay));
    window.addEventListener('touchstart', stopRestoring, { passive: true });
    window.addEventListener('pointerdown', stopRestoring, { passive: true });
    window.addEventListener('wheel', stopRestoring, { passive: true });
    window.addEventListener('keydown', stopRestoring);

    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener('touchstart', stopRestoring);
      window.removeEventListener('pointerdown', stopRestoring);
      window.removeEventListener('wheel', stopRestoring);
      window.removeEventListener('keydown', stopRestoring);
    };
  }, [activeKey, profile?.id, role]);

  useEffect(() => {
    if (!profile?.id || !role || SCROLL_CONTINUITY_EXCLUDED_TABS.includes(activeKey)) return;
    let animationFrame = 0;
    const save = () => persistContinuedScroll(
      profile.id,
      role,
      activeKey,
      window.scrollY,
      CONTINUITY_EXCLUDED_TABS,
    );
    const scheduleSave = () => {
      if (animationFrame) return;
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = 0;
        save();
      });
    };
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') save();
    };

    window.addEventListener('scroll', scheduleSave, { passive: true });
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => {
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      save();
      window.removeEventListener('scroll', scheduleSave);
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', saveWhenHidden);
    };
  }, [activeKey, profile?.id, role]);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    const measureHeader = () => setHeaderHeight(Math.ceil(header.getBoundingClientRect().height));
    measureHeader();

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureHeader);
    observer?.observe(header);
    window.addEventListener('resize', measureHeader);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureHeader);
    };
  }, []);

  // The browser/native Back gesture delegates to the visible app hierarchy.
  // Switching sections replaces the history slot; it never stacks old sections.
  useLayoutEffect(() => {
    syncAppBackHistory(window.history, activeKey, homeKey, tabUrl);
  }, [activeKey, homeKey]);

  useEffect(() => {
    let lastBack: { source: 'native' | 'edge'; time: number } | null = null;
    const performBack = (source: 'native' | 'edge') => {
      const route = routeRef.current;
      if (source === 'native') syncAppBackHistory(window.history, route.activeKey, route.homeKey, tabUrl, true);
      const now = Date.now();
      if (lastBack && lastBack.source !== source && now - lastBack.time < 400) return;
      lastBack = { source, time: now };
      if (!window.dispatchEvent(new Event(APP_OVERLAY_BACK_EVENT, { cancelable: true }))) return;
      if (route.mobileNavOpen) {
        setMobileNavOpen(false);
        return;
      }
      if (route.onBackOverlay?.()) return;
      if (backLayers.back()) return;
      const destination = sectionBackDestination(route.activeKey, route.navActiveKey, route.homeKey);
      if (destination === null) return; // The dashboard is Home, not an exit.
      signalQuizExitFor(destination);
      onNavigateRef.current(destination);
    };
    const handlePopState = () => performBack('native');
    const activateHomeGuard = (event: Event) => {
      if (activatedHomeGuard || !event.isTrusted) return;
      const route = routeRef.current;
      try {
        syncAppBackHistory(window.history, route.activeKey, route.homeKey, tabUrl, true);
        activatedHomeGuard = true;
      } catch { /* The direct edge gesture still follows the app route. */ }
    };
    let edgeStart: { id: number; x: number; y: number; width: number } | null = null;
    const touchStart = (event: TouchEvent) => {
      edgeStart = null;
      if (event.touches.length !== 1 || window.getSelection()?.toString()) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      const touch = event.touches[0];
      if (isAppBackEdge(touch.clientX, window.innerWidth)) edgeStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY, width: window.innerWidth };
    };
    const touchMove = (event: TouchEvent) => {
      if (!edgeStart || event.touches.length !== 1) { edgeStart = null; return; }
      const touch = event.touches[0];
      if (touch.identifier === edgeStart.id && appBackSwipeDirection(edgeStart.x, edgeStart.y, touch.clientX, touch.clientY, edgeStart.width, 12) && event.cancelable) event.preventDefault();
    };
    const touchEnd = (event: TouchEvent) => {
      const start = edgeStart;
      edgeStart = null;
      if (!start || event.touches.length || window.getSelection()?.toString()) return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id);
      if (touch && appBackSwipeDirection(start.x, start.y, touch.clientX, touch.clientY, start.width)) performBack('edge');
    };
    const touchCancel = () => { edgeStart = null; };
    window.addEventListener('popstate', handlePopState);
    document.addEventListener('pointerup', activateHomeGuard, true);
    document.addEventListener('touchend', activateHomeGuard, true);
    document.addEventListener('touchstart', touchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', touchMove, { passive: false, capture: true });
    document.addEventListener('touchend', touchEnd, { passive: true, capture: true });
    document.addEventListener('touchcancel', touchCancel, { passive: true, capture: true });
    return () => {
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('pointerup', activateHomeGuard, true);
      document.removeEventListener('touchend', activateHomeGuard, true);
      document.removeEventListener('touchstart', touchStart, true);
      document.removeEventListener('touchmove', touchMove, true);
      document.removeEventListener('touchend', touchEnd, true);
      document.removeEventListener('touchcancel', touchCancel, true);
    };
  }, [backLayers, signalQuizExitFor]);

  const navigate = (key: string) => {
    signalQuizExitFor(key);
    onNavigate(key);
    setMobileNavOpen(false);
  };

  useEffect(() => {
    if (!mobileNavOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    const openForGuide = () => {
      if (window.matchMedia('(max-width: 767px)').matches) setMobileNavOpen(true);
    };
    window.addEventListener(OPEN_APP_NAVIGATION_EVENT, openForGuide);
    return () => window.removeEventListener(OPEN_APP_NAVIGATION_EVENT, openForGuide);
  }, []);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, []);

  useEffect(() => {
    setSoundscapeAudience(role === 'instructor' ? 'instructors' : role === 'sentry' ? 'sentries' : 'cadets');
  }, [role]);

  useEffect(() => {
    const key = `${activeKey} ${headerTitle}`.toLowerCase();
    let mood: SoundMood = 'default';
    if (role === 'instructor' && activeKey === 'dashboard') mood = 'instructor_overview';
    else if (role === 'sentry' && activeKey === 'overview') mood = 'home';
    else if (key.includes('dashboard') || key.includes('home')) mood = 'home';
    else if (key.includes('reading') || key.includes('narrative') || key.includes('devotion')) mood = 'reading';
    else if (key.includes('tent')) mood = 'tent';
    else if (key.includes('arena') || key.includes('daily game') || key.includes('game')) mood = 'game';
    else if (key.includes('quiz')) mood = 'quiz';
    else if (key.includes('streak') || key.includes('challenge board') || key.includes('leaderboard')) mood = 'board';
    else if (key.includes('award')) mood = 'awards';
    else if (key.includes('market') || key.includes('store')) mood = 'market';
    void setSoundscapeMood(mood);
  }, [activeKey, headerTitle, role]);

  useEffect(() => () => { void stopSoundscape(); }, []);

  useEffect(() => {
    let mounted = true;
    const audience = role === 'instructor' ? 'instructors' : role === 'sentry' ? 'sentries' : 'cadets';
    fetchPanelImageSetting('weekly_background', ['all', audience])
      .then((image) => {
        if (mounted) setWeeklyBackground(image);
      })
      .catch(() => {
        if (mounted) setWeeklyBackground(null);
      });
    return () => {
      mounted = false;
    };
  }, [role]);

  useEffect(() => {
    const playButtonTone = (event: MouseEvent) => {
      const button = (event.target as HTMLElement | null)?.closest('button');
      if (button && !button.disabled) void playInterfaceTone();
    };
    document.addEventListener('click', playButtonTone);
    return () => document.removeEventListener('click', playButtonTone);
  }, []);

  return (
    <AppBackLayersContext.Provider value={backLayers}>
    <div className="relative min-h-screen flex overflow-x-clip bg-navy">
      {weeklyBackground && (
        <PanelImageBackdrop
          image={weeklyBackground}
          className="weekly-app-background fixed z-0"
          imageClassName="weekly-app-background-image"
          veilClassName=""
          opacityFallback={24}
          modeFilter={false}
        />
      )}
      {/* Sidebar */}
      <aside className="fixed left-0 top-0 z-30 hidden h-screen w-60 flex-shrink-0 flex-col border-r border-border bg-navy-2 md:flex">
        <div className="p-5 border-b border-border">
          <div className="flex items-center gap-2.5">
            <DoveMark size={28} />
            <div>
              <h1 className="font-display font-extrabold text-peri text-base leading-none">FULL</h1>
              <p className="text-peri-dim text-xs font-bold tracking-[0.2em] leading-none mt-0.5">CIRCLE</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => (
            <button
              key={item.key}
              data-guide-nav={item.key}
              disabled={item.disabled}
              title={item.title}
              onClick={() => navigate(item.key)}
              aria-current={navActiveKey === item.key ? 'page' : undefined}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold transition-all duration-150 disabled:opacity-45',
                navActiveKey === item.key
                  ? 'bg-navy-4 text-peri border border-border-bright shadow-sm'
                  : 'text-peri-dim hover:bg-navy-3 hover:text-peri',
              )}
            >
              <item.icon size={18} />
              <span className="flex-1 text-left">{item.label}</span>
              {(navBadges[item.key] || 0) > 0 && (
                <span className="notification-badge-ring flex h-5 w-5 items-center justify-center rounded-full border-2 bg-coral p-0 text-[9px] font-bold leading-none text-white shadow-sm">
                  {navBadges[item.key] > 9 ? '9+' : navBadges[item.key]}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="shrink-0 p-3 border-t border-border">
          <button type="button" onClick={() => openProfileCv(profile?.id)} className="mb-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-navy-3" aria-label="Open my Full Circle profile">
            <span className="relative inline-flex shrink-0">
              <UserAvatar profileClickable={false} userId={profile?.id} name={profile?.display_name} avatarUrl={profile?.avatar_url} className="h-8 w-8" />

            </span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-peri truncate">{profile?.display_name}</p>
              <p className="text-xs text-peri-dim truncate">{profile?.email}</p>
            </div>
          </button>
          <div className="grid grid-cols-2 gap-1">
            <button type="button" onClick={handleSwitchAccount} className="btn-ghost justify-start text-xs"><UsersRound size={16} /> Switch account</button>
            <button type="button" onClick={handleSignOut} className="btn-ghost justify-end text-xs"><LogOut size={16} /> Sign Out</button>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 md:ml-60">
        <header ref={headerRef} className="app-safe-header fixed left-0 right-0 top-0 z-30 border-b border-border bg-navy-2 px-3 py-2 shadow-sm sm:px-4 sm:py-3 md:left-60 md:px-6">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-3">
            <div className="flex min-w-0 items-start justify-between gap-2 md:flex-1">
              <div className="flex min-w-0 items-start gap-2">
                <button
                  onClick={() => setMobileNavOpen((open) => !open)}
                  data-guide="app-navigation-toggle"
                  className="md:hidden inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-border bg-navy-3 text-peri-dim shadow-sm hover:text-peri"
                  aria-label={mobileNavOpen ? 'Close dashboard menu' : 'Open dashboard menu'}
                  aria-expanded={mobileNavOpen}
                >
                  {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
                </button>
                <div className="min-w-0 pt-0.5">
                  <h2 className="font-display font-extrabold text-peri text-base leading-tight truncate md:text-lg">{headerTitle}</h2>
                  {headerSubtitle && <p className="hidden text-xs text-peri-dim truncate font-medium sm:block">{headerSubtitle}</p>}
                  <RegionSwitcher/>
                </div>
              </div>
              <div className="flex flex-shrink-0 items-center gap-2">
                <CallButton />
                <SoundToggle />
                {notificationHeader}
              </div>
            </div>
            <div className="flex max-w-full items-center gap-2 overflow-x-auto overscroll-x-contain pb-1 pt-2 md:flex-shrink-0 md:justify-end md:overflow-visible md:py-0">
              {profile?.player_number && (
                <span
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-peri/35 bg-peri-soft px-2.5 font-display text-xs font-black tabular-nums text-peri"
                  title="Resident / Player Number"
                  aria-label={`Resident / Player Number ${formatPlayerNumber(profile.player_number)}`}
                >
                  {formatPlayerNumber(profile.player_number)}
                </span>
              )}
              {rightHeader}
            </div>
          </div>
        </header>
        <div aria-hidden="true" className="shrink-0" style={{ height: headerHeight }} />

        {/* Mobile side dashboard */}
        <div
          className={cn(
            'md:hidden fixed inset-0 z-[80] transition-opacity duration-300',
            mobileNavOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <button
            type="button"
            className="absolute inset-0 bg-ink/45"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close dashboard menu"
          />
          <aside
            className={cn(
              'safe-area-top safe-area-left safe-area-bottom absolute left-0 top-0 flex h-full h-[100dvh] max-h-full w-[86vw] max-w-[340px] flex-col border-r border-border bg-navy-2 shadow-2xl transition-transform duration-300 ease-out',
              mobileNavOpen ? 'translate-x-0' : '-translate-x-full',
            )}
          >
            <div className="flex items-center justify-between border-b border-border p-4">
              <div className="flex items-center gap-2.5">
                <DoveMark size={28} />
                <div>
                  <h1 className="font-display font-extrabold text-peri text-base leading-none">FULL</h1>
                  <p className="text-peri-dim text-xs font-bold tracking-[0.2em] leading-none mt-0.5">CIRCLE</p>
                </div>
              </div>
              <button
                onClick={() => setMobileNavOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-navy-3 text-peri-dim hover:text-peri"
                aria-label="Close dashboard menu"
              >
                <X size={16} />
              </button>
            </div>

            <div className="shrink-0 border-b border-border p-3">
              <button type="button" onClick={() => { openProfileCv(profile?.id); setMobileNavOpen(false); }} className="flex w-full items-center gap-2.5 rounded-lg bg-navy-3 px-3 py-2 text-left transition-colors hover:bg-navy-4" aria-label="Open my Full Circle profile">
                <span className="relative inline-flex shrink-0">
                  <UserAvatar profileClickable={false} userId={profile?.id} name={profile?.display_name} avatarUrl={profile?.avatar_url} className="h-8 w-8" />

                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-peri truncate">{profile?.display_name}</p>
                  <p className="text-xs text-peri-dim truncate">{profile?.email}</p>
                </div>
              </button>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" onClick={handleSwitchAccount} className="btn-secondary min-h-11 justify-center gap-1.5 text-xs"><UsersRound size={16} /> Switch account</button>
                <button type="button" onClick={handleSignOut} className="btn-secondary min-h-11 justify-center gap-1.5 text-xs" aria-label="Sign out"><LogOut size={16} /> Sign Out</button>
              </div>
            </div>

            <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 space-y-1">
              {navItems.map((item) => (
                <button
                  key={item.key}
                  data-guide-nav={item.key}
                  disabled={item.disabled}
                  title={item.title}
                  onClick={() => navigate(item.key)}
                  aria-current={navActiveKey === item.key ? 'page' : undefined}
                  className={cn(
                    'relative flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold transition-all disabled:opacity-45',
                    navActiveKey === item.key
                      ? 'bg-navy-4 text-peri border border-border-bright shadow-sm'
                      : 'text-peri-dim hover:bg-navy-3 hover:text-peri',
                  )}
                >
                  <item.icon size={18} />
                  <span className="flex-1 text-left truncate">{item.label}</span>
                  {(navBadges[item.key] || 0) > 0 && (
                    <span className="notification-badge-ring flex h-5 w-5 items-center justify-center rounded-full border-2 bg-coral p-0 text-[9px] font-bold leading-none text-white shadow-sm">
                      {navBadges[item.key] > 9 ? '9+' : navBadges[item.key]}
                    </span>
                  )}
                </button>
              ))}
            </nav>


          </aside>
        </div>

        <main className={fullChat ? "flex-1 w-full min-h-0" : "flex-1 w-full max-w-6xl mx-auto px-3 py-4 sm:px-4 md:p-6"} style={{ '--app-header-height': `${headerHeight}px`, paddingBottom: bottomNavItems?.length && !fullChat ? 'calc(5rem + env(safe-area-inset-bottom, 0px))' : undefined } as CSSProperties}>{children}</main>
        {bottomNavItems?.length && !fullChat && !mobileNavOpen && <nav aria-label="Quick navigation" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-navy-2/95 px-1 pt-1 backdrop-blur-lg md:left-60" style={{paddingBottom:'max(0.35rem, env(safe-area-inset-bottom, 0px))'}}>
          {bottomNavItems.map(({key,label,icon: Icon}) => <button key={key} type="button" aria-current={navActiveKey===key?'page':undefined} onClick={()=>navigate(key)} className={`relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg py-2 text-[10px] font-semibold ${navActiveKey===key?'text-brass bg-brass-soft':'text-stone hover:text-ink'}`}><span className="relative"><Icon size={21}/>{(navBadges[key]||0)>0&&<span className="absolute -right-2 -top-1 min-w-4 rounded-full bg-coral px-1 text-center text-[9px] text-white">{navBadges[key]>9?'9+':navBadges[key]}</span>}</span><span className="truncate max-w-full">{label}</span></button>)}
        </nav>}
      </div>
    </div>
    </AppBackLayersContext.Provider>
  );
}

export function StatCard({ icon: Icon, label, value, sublabel, color }: {
  icon: ElementType; label: string; value: ReactNode; sublabel?: string; color?: string;
}) {
  return (
    <div className="card p-4 card-hover">
      <div className="flex items-start justify-between">
        <div>
          <p className="eyebrow">{label}</p>
          <p className="font-display text-2xl font-extrabold text-peri mt-1">{value}</p>
          {sublabel && <p className="text-xs text-peri-dim mt-0.5 font-medium">{sublabel}</p>}
        </div>
        <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: `${color || '#DDE3FF'}15` }}>
          <Icon size={20} color={color || '#DDE3FF'} />
        </div>
      </div>
    </div>
  );
}

export function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-3">
      <div>
        <h3 className="font-display font-bold text-peri text-lg">{title}</h3>
        {subtitle && <p className="text-sm text-peri-dim font-medium">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, message }: { icon: ElementType; title: string; message: string }) {
  return (
    <div className="card p-8 text-center">
      <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-navy-3 mb-3">
        <Icon size={24} className="text-peri-dim" />
      </div>
      <h3 className="font-display font-bold text-peri mb-1">{title}</h3>
      <p className="text-sm text-peri-dim max-w-sm mx-auto">{message}</p>
    </div>
  );
}
