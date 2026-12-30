import { usePersonalDeadlineTimezone } from './lib/usePersonalDeadlineTimezone';
import { TentInvitationGate } from './TentInvitationGate';
import { interfaceLanguage } from './lib/regionalPreferences';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { APP_OVERLAY_BACK_EVENT } from './lib/appBackNavigation';
import { useAuth } from './context/AuthContext';
import { useScrollBoundaryFades } from './lib/useScrollBoundaryFades';
import { AuthScreen } from './screens/AuthScreen';
import { Dove } from './components/Dove';
import { PWAInstallPrompt } from './components/PWAInstallPrompt';
import { PWAUpdateNotification } from './components/PWAUpdateNotification';
import { PasswordUpdateFlow } from './components/PasswordUpdateFlow';
import { ProfileOnboarding } from './components/ProfileOnboarding';
import { useFrenchUiTranslation } from './lib/frenchUi';
import { importWithRetry } from './lib/importWithRetry';
import { LogOut, RefreshCw } from 'lucide-react';
import { isInstalledApp } from './lib/appDisplayMode';
import { readShareDestination, shareDestinationMode, openShareInAppUrl, closeShareUrl } from './lib/shareDestination';
import { supabase } from './lib/supabase';
import type { CampAccess } from './screens/admin/CampWorkspace';
import { readVerifiedMemberCamp, rememberVerifiedMemberCamp } from './lib/campAccessRecovery';
import { NonBlockingErrorBoundary } from './components/NonBlockingErrorBoundary';

const CadetApp = lazy(() => importWithRetry(() => import('./screens/cadet/CadetApp').then((module) => ({ default: module.CadetApp }))));
const SentryApp = lazy(() => importWithRetry(() => import('./screens/sentry/SentryApp').then((module) => ({ default: module.SentryApp }))));
const CampWorkspace = lazy(() => importWithRetry(() => import('./screens/admin/CampWorkspace').then(({ CampWorkspace }) => ({ default: CampWorkspace }))));
const InstructorApp = lazy(() => importWithRetry(() => import('./screens/instructor/InstructorApp').then((module) => ({ default: module.InstructorApp }))));
const PublicShareScreen = lazy(() => importWithRetry(() => import('./screens/PublicShareScreen').then((module) => ({ default: module.PublicShareScreen }))));
const PublicArenaScreen = lazy(() => importWithRetry(() => import('./screens/PublicArenaScreen').then((module) => ({ default: module.PublicArenaScreen }))));
const AuthenticatedOverlays = lazy(() => importWithRetry(() => import('./components/AuthenticatedOverlays').then((module) => ({ default: module.AuthenticatedOverlays }))));
const ProfileCvHost = lazy(() => importWithRetry(() => import('./components/ProfileCvModal').then((module) => ({ default: module.ProfileCvHost }))));

const MemberShareDestination = lazy(() => importWithRetry(() => import('./screens/MemberShareDestination').then((module) => ({ default: module.MemberShareDestination }))));

const SCRIPTURE_FACTS = [
  'The word "disciple" comes from the Latin discere — to learn.',
  'The Psalms were sung in the Temple long before they were read in print.',
  'A denarius was a day\'s wage for a laborer in first-century Judea.',
  'The Septuagint translated Hebrew scripture into Greek in Alexandria.',
  'Cuneiform is the oldest known system of writing — over 5,000 years old.',
  'The laurel wreath crowned victors in the ancient Greek and Roman world.',
  'The book of Isaiah spans over 700 years of prophetic tradition.',
];

function ScreenLoader({ label = 'Opening Full Circle' }: { label?: string }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-4 overflow-hidden bg-navy px-4">
      <Dove size={88} className="animate-float" />
      <p className="text-sm font-semibold text-peri-dim">{label}</p>
      <div className="h-1 w-40 overflow-hidden rounded-full bg-navy-3"><div className="h-full w-2/5 animate-pulse rounded-full bg-peri" /></div>
    </div>
  );
}

function isPasswordRecoveryUrl() {
  if (typeof window === 'undefined') return false;
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return search.get('reset-password') === '1'
    || search.get('type') === 'recovery'
    || hash.get('type') === 'recovery';
}

function AccountSwitchDialog() {
  const { session, cancelAccountSwitch } = useAuth();
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    const back = (event: Event) => {
      event.preventDefault();
      if (!busyRef.current) cancelAccountSwitch();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') back(event);
      if (event.key !== 'Tab') return;
      const elements = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]') || []);
      const first = elements[0], last = elements[ elements.length - 1 ];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener(APP_OVERLAY_BACK_EVENT, back);
    document.addEventListener('keydown', keydown);
    return () => {
      window.removeEventListener(APP_OVERLAY_BACK_EVENT, back);
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = overflow;
      previous?.focus({ preventScroll: true });
    };
  }, [cancelAccountSwitch]);
  return <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Switch account" className="fixed inset-0 z-[2147483600] overflow-y-auto overscroll-contain bg-navy">
    <AuthScreen accountSwitch={{ currentEmail: session?.user.email, onCancel: cancelAccountSwitch, onBusyChange: setBusy }} />
  </div>;
}

export default function App() {
  useScrollBoundaryFades();
  const { session, profile, role, configError, loading, confirmationFeedback, refreshProfile, signOut, accountSwitchRequested } = useAuth();
  const [factIndex, setFactIndex] = useState(0);
  const [shareDismissed, setShareDismissed] = useState(false);
  const shareTarget = shareDismissed ? null : readShareDestination(window.location.search);
  const shareMode = shareDestinationMode(Boolean(session), isInstalledApp(), new URLSearchParams(window.location.search).get('fc-open-app') === '1');
  const closeSharedDestination = () => { window.history.replaceState(null, '', closeShareUrl(window.location.href)); setShareDismissed(true); };
  const [profileRecoveryBusy, setProfileRecoveryBusy] = useState(false);
  const [authenticatedOverlaysReady, setAuthenticatedOverlaysReady] = useState(false);
  const authenticatedUserId = session?.user.id || null;
  const [campLookup, setCampLookup] = useState<{ userId: string; access?: CampAccess } | null>(null);
  const [campRetry, setCampRetry] = useState(0);
  useEffect(() => {
    if (!authenticatedUserId) {
      setCampLookup(null);
      return;
    }
    // A successful prior 'none' response only permits the ordinary member UI.
    // Staff access is never cached; it must be verified on every session.
    const verifiedMember = readVerifiedMemberCamp(authenticatedUserId);
    if (verifiedMember) setCampLookup({ userId: authenticatedUserId, access: verifiedMember });
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_camp_workspace');
        if (!active) return;
        if (error?.code === 'PGRST202') {
          // Backward compatibility with a missing RPC on older installations.
          setCampLookup({ userId: authenticatedUserId, access: { role: 'none' } });
        } else if (error || !data || !['none', 'admin', 'instructor'].includes(data.role)) {
          if (!verifiedMember) setCampLookup({ userId: authenticatedUserId });
        } else {
          rememberVerifiedMemberCamp(authenticatedUserId, data.role);
          setCampLookup({ userId: authenticatedUserId, access: data as CampAccess });
        }
      } catch {
        if (active && !verifiedMember) setCampLookup({ userId: authenticatedUserId });
      }
    })();
    return () => { active = false; };
  }, [authenticatedUserId, campRetry]);
  const authenticatedProfileId = profile?.id || null;
  usePersonalDeadlineTimezone(authenticatedProfileId);
  const language = interfaceLanguage(profile?.language_code);
  useFrenchUiTranslation(language);
  const passwordRecovery = useMemo(() => {
    return isPasswordRecoveryUrl();
  }, []);
  const publicShare = useMemo(() => {
    const search = new URLSearchParams(window.location.search);
    const kind = search.get('share');
    if (kind === 'reading' && search.get('date')) return { kind: 'reading' as const, value: search.get('date')! };
    if (kind === 'quiz' && search.get('id')) return { kind: 'quiz' as const, value: search.get('id')! };
    if (kind === 'game' && search.get('date')) return { kind: 'game' as const, value: search.get('date')! };
    if (kind === 'birthday' && search.get('id') && search.get('date')) return { kind: 'birthday' as const, value: search.get('id')!, date: search.get('date')! };
    return null;
  }, []);
  const signupRequested = useMemo(() => new URLSearchParams(window.location.search).get('signup') === '1', []);
  const publicArenaRoomId = useMemo(() => {
    const search = new URLSearchParams(window.location.search);
    return search.get('share') === 'arena' ? search.get('id') : null;
  }, []);

  useEffect(() => {
    if (!loading) return;
    const interval = setInterval(() => {
      setFactIndex((i) => (i + 1) % SCRIPTURE_FACTS.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [loading]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (!authenticatedUserId || !authenticatedProfileId) {
      setAuthenticatedOverlaysReady(false);
      return;
    }
    // Let authentication and the dashboard settle before nonessential global
    // services start their additional RPCs during peak database contention.
    const timer = window.setTimeout(() => setAuthenticatedOverlaysReady(true), 15_000);
    return () => window.clearTimeout(timer);
  }, [authenticatedProfileId, authenticatedUserId]);

  useEffect(() => {
    if (!session || profile || loading) return;
    let active = true;
    let inFlight = false;

    const recover = async () => {
      // During an outage, retries must never stack or run in background tabs.
      if (!active || inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      setProfileRecoveryBusy(true);
      try {
        await refreshProfile();
      } catch (error) {
        console.warn('Account profile recovery is still pending:', error);
      } finally {
        inFlight = false;
        if (active) setProfileRecoveryBusy(false);
      }
    };

    void recover();
    const onVisible = () => { if (document.visibilityState === 'visible') void recover(); };
    const interval = window.setInterval(() => { void recover(); }, 30_000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loading, profile, refreshProfile, session]);

  // Installation remains user-directed, while service-worker updates are
  // applied automatically by registerServiceWorker.
  const overlays = <>
    <NonBlockingErrorBoundary name="install prompt"><PWAInstallPrompt /></NonBlockingErrorBoundary>
    <NonBlockingErrorBoundary name="update notice"><PWAUpdateNotification /></NonBlockingErrorBoundary>
    {session && profile && <NonBlockingErrorBoundary name="profile"><Suspense fallback={null}><ProfileCvHost key={session.user.id} /></Suspense></NonBlockingErrorBoundary>}
    {session && profile && authenticatedOverlaysReady && (
      <NonBlockingErrorBoundary name="authenticated overlays">
        <Suspense fallback={null}><AuthenticatedOverlays key={session.user.id} /></Suspense>
      </NonBlockingErrorBoundary>
    )}
    {session && accountSwitchRequested && <AccountSwitchDialog key={session.user.id} />}
  </>;

  const visitorAppLink = <div className="bg-navy px-4 py-3 text-center text-sm text-peri"><a href={openShareInAppUrl(window.location.href)} className="underline">Already use Full Circle? Open in app</a></div>;

  if (shareTarget && loading) return <ScreenLoader label="Opening shared Full Circle page" />;

  if (publicArenaRoomId && !session && !loading && !configError && shareMode === 'visitor' && !shareDismissed) {
    return <>{overlays}{visitorAppLink}<Suspense fallback={<ScreenLoader label="Opening Arena witness room" />}><PublicArenaScreen roomId={publicArenaRoomId} /></Suspense></>;
  }

  if (publicShare && !configError && shareMode === 'visitor' && !shareDismissed) {
    return <>{overlays}{visitorAppLink}<Suspense fallback={<ScreenLoader label="Opening shared Full Circle page" />}><PublicShareScreen kind={publicShare.kind} value={publicShare.value} date={'date' in publicShare ? publicShare.date : undefined} /></Suspense></>;
  }

  if (loading) {
    return (
      <>
        {overlays}
        <div className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden bg-navy gap-6">
          <div className="relative z-10 flex h-24 w-24 items-center justify-center" aria-label="Full Circle is loading">
            <Dove size={96} className="animate-float" />
          </div>
          <div className="relative z-10 text-center max-w-sm px-4">
            <p className="text-peri-dim text-sm font-medium animate-fade-in" key={factIndex}>
              {SCRIPTURE_FACTS[factIndex]}
            </p>
          </div>
          <div className="relative z-10 w-48 h-1 bg-navy-3 rounded-full overflow-hidden">
            <div className="h-full bg-peri rounded-full animate-pulse" style={{ width: '40%' }} />
          </div>
        </div>
      </>
    );
  }

  if (configError) {
    return (
      <>
        {overlays}
        <div className="min-h-screen flex items-center justify-center bg-navy px-4">
          <div className="card max-w-lg p-6 text-center space-y-3">
            <Dove size={64} className="mx-auto" />
            <h1 className="font-display text-2xl font-bold text-peri">Full Circle needs Supabase config</h1>
            <p className="text-sm text-peri-dim">
              Set <span className="font-bold text-peri">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-bold text-peri">VITE_SUPABASE_ANON_KEY</span>, then rebuild and redeploy the contents of the{' '}
              <span className="font-bold text-peri">dist</span> folder.
            </p>
          </div>
        </div>
      </>
    );
  }

  if (passwordRecovery && session) {
    return (
      <>
        {overlays}
        <main className="min-h-screen bg-navy px-4 py-10 flex items-center justify-center">
          <PasswordUpdateFlow
            email={profile?.email || session.user.email || ''}
            recoveryMode
            onDone={() => {
              window.history.replaceState({}, '', window.location.pathname);
              window.location.reload();
            }}
          />
        </main>
      </>
    );
  }

  if (!session) {
    return (
      <>
        {overlays}
        {signupRequested ? (
          <AuthScreen
            initialMode="signup"
            initialNotice={confirmationFeedback?.kind === 'success' ? confirmationFeedback.message : (passwordRecovery ? 'Open the reset link from your email. If it has already opened, sign in here with your new password.' : undefined)}
            initialError={confirmationFeedback?.kind === 'error' ? confirmationFeedback.message : undefined}
          />
        ) : (
          <AuthScreen
            initialMode="signin"
            initialNotice={confirmationFeedback?.kind === 'success' ? confirmationFeedback.message : (passwordRecovery ? 'Open the reset link from your email. If it has already opened, sign in here with your new password.' : undefined)}
            initialError={confirmationFeedback?.kind === 'error' ? confirmationFeedback.message : undefined}
          />
        )}
      </>
    );
  }

  // Resolve staff access before rendering any member onboarding or guide.
  if (campLookup?.userId !== session.user.id) return <ScreenLoader label="Checking camp access" />;
  if (!campLookup.access) {
    return (
      <main className="min-h-screen bg-navy px-4 py-10">
        <section className="card mx-auto max-w-md space-y-3 p-5 text-ink" role="alert">
          <p className="font-semibold">Full Circle is having trouble reaching the camp server.</p>
          <p className="text-sm">You are still signed in. Your account and camp assignment are not lost. Retry the camp check without restarting the whole app.</p>
          <button className="btn-primary" onClick={() => setCampRetry((value) => value + 1)}>Retry camp access</button>
          <button className="btn-secondary ml-2" onClick={() => void signOut()}>Sign out</button>
        </section>
      </main>
    );
  }
  if (campLookup.access.role !== 'none') {
    return <>{accountSwitchRequested && <AccountSwitchDialog key={session.user.id} />}<Suspense fallback={<ScreenLoader label="Opening camp workspace" />}><CampWorkspace key={session.user.id} initial={campLookup.access} /></Suspense></>;
  }

  if (!profile) {
    return (
      <>
        {overlays}
        <main className="min-h-screen bg-navy px-4 py-10 flex items-center justify-center">
          <section className="card w-full max-w-md p-6 text-center" aria-live="polite">
            <Dove size={72} className="mx-auto" />
            <h1 className="mt-4 font-display text-2xl font-bold text-ink">Restoring your account</h1>
            <p className="mt-2 text-sm leading-relaxed text-stone">
              You are signed in. Full Circle is reconnecting your camp profile, so you will not be sent back through signup.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button type="button" className="btn-primary" disabled={profileRecoveryBusy} onClick={() => void refreshProfile()}>
                <RefreshCw size={16} className={profileRecoveryBusy ? 'animate-spin' : ''} />
                {profileRecoveryBusy ? 'Restoring...' : 'Retry now'}
              </button>
              <button type="button" className="btn-secondary" onClick={() => void signOut()}>
                <LogOut size={16} /> Sign out
              </button>
            </div>
          </section>
        </main>
      </>
    );
  }

  const profileSetupComplete = profile.onboarding_completed === true
    && Boolean(profile.country_code?.trim())
    && Boolean(profile.whatsapp_number?.trim())
    && Boolean(profile.language_code?.trim())
    && Boolean(profile.timezone?.trim());

  if (!profileSetupComplete) {
    return <>{overlays}<ProfileOnboarding /></>;
  }

  const guard = (content: React.ReactElement) => role === 'sentry' || role === 'instructor' ? content : <TentInvitationGate key={session.user.id} signOut={signOut} fr={language === 'fr'}>{content}</TentInvitationGate>;
  if (shareTarget) return guard(<>{overlays}<Suspense fallback={<ScreenLoader />}><MemberShareDestination target={shareTarget} onHome={closeSharedDestination} /></Suspense></>);

  const app = role === 'instructor'
    ? <InstructorApp key={session.user.id} />
    : role === 'sentry'
      ? <SentryApp key={session.user.id} />
      : <CadetApp key={session.user.id} />;

  return guard(<>{overlays}<Suspense fallback={<ScreenLoader />}>{app}</Suspense></>);
}
