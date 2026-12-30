import { rememberAccountEmail, clearRecentAccountEmails } from '../lib/accountSwitch';
import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react';
import type { PostgrestSingleResponse, Session } from '@supabase/supabase-js';
import { clearEmailConfirmationLink, emailConfirmationRedirectUrl, initialEmailConfirmationError, readEmailConfirmationLink } from '../lib/emailConfirmation';
import { supabase, supabaseConfigError, supabaseUrl } from '../lib/supabase';
import { fetchOwnProfile } from '../lib/profileAccess';
import type { Profile, Role, RoleAssignment } from '../lib/types';

interface AuthContextValue {
  session: Session | null;
  profile: Profile | null;
  role: Role | null;
  roleAssignment: RoleAssignment | null;
  configError: string | null;
  loading: boolean;
  confirmationFeedback: { kind: 'error' | 'success'; message: string } | null;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, displayName: string, role: Role, matricule?: string) => Promise<{ error: string | null; notice?: string | null }>;
  resendConfirmation: (email: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  accountSwitchRequested: boolean;
  beginAccountSwitch: () => void;
  cancelAccountSwitch: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const IDENTITY_CACHE_PREFIX = 'full-circle-identity:';
const IDENTITY_CACHE_MAX_AGE_MS = 31 * 24 * 60 * 60 * 1000;

interface CachedIdentity {
  profile: Profile;
  roleAssignment: RoleAssignment;
  cachedAt: number;
}

function readCachedIdentity(userId: string): CachedIdentity | null {
  try {
    const raw = window.localStorage.getItem(`${IDENTITY_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedIdentity;
    if (cached.profile?.id !== userId || cached.roleAssignment?.user_id !== userId) return null;
    if (!Number.isFinite(cached.cachedAt) || Date.now() - cached.cachedAt > IDENTITY_CACHE_MAX_AGE_MS) {
      window.localStorage.removeItem(`${IDENTITY_CACHE_PREFIX}${userId}`);
      return null;
    }
    return cached;
  } catch {
    return null;
  }
}

function writeCachedIdentity(profile: Profile, roleAssignment: RoleAssignment) {
  try {
    window.localStorage.setItem(`${IDENTITY_CACHE_PREFIX}${profile.id}`, JSON.stringify({
      profile,
      roleAssignment,
      cachedAt: Date.now(),
    } satisfies CachedIdentity));
  } catch {
    // Private browsing and full device storage must not block sign-in.
  }
}

function clearLocalAuthStorage() {
  if (typeof window === 'undefined') return;
  let projectRef: string | null = null;
  try {
    projectRef = supabaseUrl ? new URL(supabaseUrl).hostname.split('.')[0] : null;
  } catch {
    projectRef = null;
  }
  const expectedKey = projectRef ? `sb-${projectRef}-auth-token` : null;

  (['localStorage', 'sessionStorage'] as const).forEach((storageName) => {
    try {
      const storage = window[storageName];
      if (expectedKey) storage.removeItem(expectedKey);
      for (let i = storage.length - 1; i >= 0; i -= 1) {
        const key = storage.key(i);
        if (key && (/^sb-.+-auth-token$/.test(key) || key.startsWith(IDENTITY_CACHE_PREFIX))) storage.removeItem(key);
      }
    } catch {
      // Strict mobile privacy modes can expose storage while blocking access.
    }
  });
}

function storeRoleHint(userId: string, role: Role) {
  try {
    window.localStorage.setItem(`full-circle-role-hint:${userId}`, role);
  } catch {
    // The role is already held in React state when storage is unavailable.
  }
}

function readRoleHint(userId: string): Role {
  try {
    const role = window.localStorage.getItem(`full-circle-role-hint:${userId}`);
    if (role === 'instructor' || role === 'sentry' || role === 'cadet') return role;
  } catch {
    // A first mobile launch can deny storage while the live role request runs.
  }
  return 'cadet';
}

function waitFor<T>(promise: Promise<T>, milliseconds: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error(`${label} timed out`)), milliseconds);
    promise.then(
      (value) => {
        window.clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

async function waitForAbortable<T>(
  operation: (signal: AbortSignal) => PromiseLike<T>,
  milliseconds: number,
  label: string,
): Promise<T> {
  const controller = new AbortController();
  try {
    return await waitFor(Promise.resolve(operation(controller.signal)), milliseconds, label);
  } finally {
    controller.abort();
  }
}

function pause(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, updateSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roleAssignment, setRoleAssignment] = useState<RoleAssignment | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmationFeedback, setConfirmationFeedback] = useState<{ kind: 'error' | 'success'; message: string } | null>(
    initialEmailConfirmationError ? { kind: 'error', message: initialEmailConfirmationError } : null,
  );
  const [accountSwitchRequested, setAccountSwitchRequested] = useState(false);
  const authOperationRef = useRef(false);
  const authRevisionRef = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  const profileRef = useRef<Profile | null>(null);
  const profileLoadRef = useRef<{ userId: string; revision: number; promise: Promise<void> } | null>(null);
  const setSession = useCallback((value: Session | null) => {
    sessionRef.current = value;
    updateSession(value);
  }, []);


  const beginAccountSwitch = useCallback(() => {
    if (!sessionRef.current || authOperationRef.current) return;
    rememberAccountEmail(sessionRef.current.user.email);
    setAccountSwitchRequested(true);
  }, []);
  const cancelAccountSwitch = useCallback(() => {
    if (!authOperationRef.current) setAccountSwitchRequested(false);
  }, []);

  // A quiet, low-frequency foreground visit signal for opted-in email reminders.
  // The RPC stores nothing for non-subscribers and cannot affect sign-in.
  useEffect(() => {
    const id = session?.user.id;
    if (!id) return;
    let lastAttempt = 0;
    const storageKey = 'fc-email-visit:' + id;
    const record = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      let previous = lastAttempt;
      try { previous = Math.max(previous, Number(localStorage.getItem(storageKey)) || 0); } catch {}
      if (now - previous < 60 * 60 * 1000) return;
      lastAttempt = now;
      try { localStorage.setItem(storageKey, String(now)); } catch {}
      let timezone: string;
      try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return; }
      if (timezone) void supabase.rpc('record_email_activity', {p_timezone: timezone}).then(() => {}, () => {});
    };
    record();
    document.addEventListener('visibilitychange', record);
    const interval = window.setInterval(record, 60 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', record);
      window.clearInterval(interval);
    };
  }, [session?.user.id]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const applyIdentity = useCallback((prof: Profile, assignment: RoleAssignment, persist = true) => {
    profileRef.current = prof;
    setProfile(prof);
    setRoleAssignment(assignment);
    storeRoleHint(prof.id, assignment.role);
    if (persist) writeCachedIdentity(prof, assignment);
  }, []);

  const loadProfile = useCallback((userId: string) => {
    if (supabaseConfigError) return Promise.resolve();
    const revision = authRevisionRef.current;
    if (profileLoadRef.current?.userId === userId && profileLoadRef.current.revision === revision) return profileLoadRef.current.promise;
    const applyCurrentIdentity = (prof: Profile, assignment: RoleAssignment) => {
      if (revision === authRevisionRef.current && prof.id === userId && assignment.user_id === userId) {
        applyIdentity(prof, assignment);
      }
    };

    const request = (async () => {
      // The bootstrap RPC returns the signed-in person's private profile and
      // active role in one round trip. Retry briefly while a restored mobile
      // token settles, then retain the older two-query path as rollout safety.
      // Under server overload, several sequential bootstrap attempts multiply
      // connection pressure. Prefer one authoritative bootstrap request, and
      // keep an already verified local identity when that request times out.
      for (let attempt = 0; attempt < 1; attempt += 1) {
        let bootstrap: PostgrestSingleResponse<unknown> | null = null;
        try {
          bootstrap = await waitForAbortable(
            (signal) => supabase.rpc('get_my_app_bootstrap').abortSignal(signal),
            8_000,
            'Account bootstrap',
          );
        } catch (error) {
          console.warn(`Account bootstrap attempt ${attempt + 1} could not finish:`, error);
          if (attempt < 1) {
            await pause(450);
            continue;
          }
          break;
        }
        const payload = bootstrap.data as { profile?: Profile | null; role_assignment?: RoleAssignment | null } | null;
        if (!bootstrap.error && payload?.profile) {
          const prof = payload.profile;
          const assignment = payload.role_assignment || {
            id: `fallback-${userId}`,
            user_id: userId,
            role: 'cadet' as Role,
            status: 'active',
            start_date: null,
            approver_id: null,
            created_at: prof.created_at || new Date().toISOString(),
          };
          applyCurrentIdentity(prof, assignment);
          return;
        }
        if (attempt < 1 && !/could not find the function|get_my_app_bootstrap|schema cache/i.test(bootstrap.error?.message || '')) {
          await pause(350 * (attempt + 1));
          continue;
        }
        break;
      }

      if (readCachedIdentity(userId)) {
        // Existing authenticated session is preserved. Do not flood the
        // database with another profile/role fallback while Auth is timing out.
        return;
      }

      let prof: Profile | null = null;
      let profileError: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          prof = await waitForAbortable(
            (signal) => fetchOwnProfile(userId, signal),
            8_000,
            'Profile request',
          );
          if (prof) break;
        } catch (error) {
          profileError = error instanceof Error ? error : new Error('Profile loading failed.');
        }
        if (attempt < 1) await pause(500);
      }
      if (!prof && profileError) throw profileError;

      if (!prof) {
        if (revision !== authRevisionRef.current) return;
        profileRef.current = null;
        setProfile(null);
        setRoleAssignment(null);
        return;
      }

      let roleData: RoleAssignment | null = null;
      try {
        const roleResponse = await waitForAbortable<PostgrestSingleResponse<RoleAssignment | null>>(
          (signal) => supabase
            .from('role_assignments')
            .select('*')
            .eq('user_id', userId)
            .in('status', ['active', 'approved'])
            .order('created_at', { ascending: false })
            .limit(1)
            .abortSignal(signal)
            .maybeSingle(),
          8_000,
          'Role request',
        );
        roleData = roleResponse.data;
        if (roleResponse.error) console.warn('Role assignment could not load; opening with the saved role:', roleResponse.error);
      } catch (error) {
        console.warn('Role assignment timed out; opening with the saved role:', error);
      }
      const assignment = (roleData as RoleAssignment | null) || {
        id: `fallback-${userId}`,
        user_id: userId,
        role: readRoleHint(userId),
        status: 'active',
        start_date: null,
        approver_id: null,
        created_at: prof.created_at || new Date().toISOString(),
      };
      applyCurrentIdentity(prof, assignment);
    })();

    const shared = request.finally(() => {
      if (profileLoadRef.current?.promise === shared) profileLoadRef.current = null;
    });
    profileLoadRef.current = { userId, revision, promise: shared };
    return shared;
  }, [applyIdentity]);

  useEffect(() => {
    if (supabaseConfigError) {
      setLoading(false);
      return;
    }

    let active = true;
    const initialRevision = authRevisionRef.current;
    let listenerSession: Session | null | undefined;
    let recoveredSession: Session | null = null;
    const confirmationLink = readEmailConfirmationLink();
    const initialise = async () => {
      try {
        if (confirmationLink) {
          try {
            const { error } = await waitFor(supabase.auth.verifyOtp(confirmationLink), 20_000, 'Email confirmation');
            setConfirmationFeedback(error
              ? { kind: 'error', message: 'This confirmation link could not be used. It may have expired. Enter your email and request a new link.' }
              : { kind: 'success', message: 'Your email is confirmed. You can sign in now.' });
          } catch (error) {
            console.warn('Email confirmation could not finish:', error);
            setConfirmationFeedback({ kind: 'error', message: 'The connection interrupted email confirmation. Enter your email and request a new link.' });
          } finally {
            clearEmailConfirmationLink();
          }
        }
        const { data } = await waitFor(supabase.auth.getSession(), 8_000, 'Session check');
        if (!active || authOperationRef.current || initialRevision !== authRevisionRef.current) return;
        recoveredSession = data.session;
        setSession(data.session);
        if (data.session) {
          const cached = readCachedIdentity(data.session.user.id);
          if (cached) {
            applyIdentity(cached.profile, cached.roleAssignment, false);
            setLoading(false);
            void waitFor(loadProfile(data.session.user.id), 28_000, 'Profile refresh')
              .catch((error) => console.warn('Cached account opened while live profile refresh waits:', error));
            return;
          }
          await waitFor(loadProfile(data.session.user.id), 28_000, 'Profile loading');
        }
      } catch (error) {
        // A slow/offline Supabase request must not strand the app on its loading screen.
        console.warn('Auth initialisation could not complete:', error);
        if (active && !listenerSession && !authOperationRef.current && initialRevision === authRevisionRef.current) {
          setSession(recoveredSession);
          if (!recoveredSession) {
            setProfile(null);
            setRoleAssignment(null);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void initialise();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, sess) => {
      listenerSession = sess;
      // A retained-session replacement can emit a late SIGNED_OUT/INITIAL_SESSION
      // event while signIn is already establishing the requested account. The
      // successful password session is authoritative during that handoff.
      if (!sess && authOperationRef.current) return;
      if (event === 'INITIAL_SESSION') {
        if (!active || authOperationRef.current || initialRevision !== authRevisionRef.current) return;
        if (!sess) {
          if (confirmationLink) return;
          setSession(null);
          setProfile(null);
          setRoleAssignment(null);
          setLoading(false);
          return;
        }
        setSession(sess);
        const cached = readCachedIdentity(sess.user.id);
        if (cached) {
          applyIdentity(cached.profile, cached.roleAssignment, false);
          setLoading(false);
        }
        // Supabase warns against starting another Supabase request inside an
        // auth callback. Deferring avoids a mobile session-restoration deadlock.
        window.setTimeout(() => {
          if (!active) return;
          void waitFor(loadProfile(sess.user.id), 28_000, 'Profile loading')
            .catch((error) => console.warn('Initial mobile session profile could not load:', error))
            .finally(() => { if (active) setLoading(false); });
        }, 0);
        return;
      }
      // Password sign-in and signup finish their own profile handoff. Letting
      // this callback expose the session first can unmount the form before
      // complete_signup has created the profile on slower phones.
      if (sess && authOperationRef.current && event !== 'TOKEN_REFRESHED') return;
      if (sess?.user.id !== sessionRef.current?.user.id) {
        authRevisionRef.current += 1;
        profileRef.current = null;
        setProfile(null);
        setRoleAssignment(null);
        setAccountSwitchRequested(false);
      }
      setSession(sess);
      // A refreshed token does not change the profile or role. Avoid turning a
      // quick token refresh into a full-screen loading state.
      if (event === 'TOKEN_REFRESHED') return;
      if (sess) {
        // signIn performs this handoff itself. Suppressing the duplicate mobile
        // callback avoids two competing profile requests on slower devices.
        if (authOperationRef.current) return;
        const needsBlockingLoad = profileRef.current?.id !== sess.user.id;
        window.setTimeout(() => void (async () => {
          if (!active) return;
          if (needsBlockingLoad) setLoading(true);
          try {
            await waitFor(loadProfile(sess.user.id), 28_000, 'Profile loading');
          } catch (error) {
            console.warn('Profile refresh could not complete:', error);
          } finally {
            if (active && needsBlockingLoad) setLoading(false);
          }
        })(), 0);
      } else {
        profileRef.current = null;
        setProfile(null);
        setRoleAssignment(null);
      }
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, [applyIdentity, loadProfile, setSession]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (supabaseConfigError) return { error: supabaseConfigError };

    authOperationRef.current = true;
    authRevisionRef.current += 1;
    // AuthScreen owns submission loading. Global loading unmounts that form,
    // discarding its credentials and error message on an unsuccessful request.
    try {
      // signInWithPassword replaces any retained local session atomically.
      // Signing out first creates a race where a delayed SIGNED_OUT event can
      // erase the new session after a successful login on slower devices.
      const { data, error } = await waitFor(
        supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password }),
        35_000,
        'Sign-in',
      );
      if (error) return { error: error.status === 429 || /too many requests|rate.?limit/i.test(error.message)
        ? 'Too many sign-in attempts are coming from this network. Please wait about a minute before trying again. Do not repeatedly tap Sign In.'
        : /email not confirmed|confirm your email/i.test(error.message)
          ? 'Your email is not confirmed yet. Open the newest confirmation link or request a new one below.'
        : /connection is taking too long|timed out|service.*slow/i.test(error.message)
          ? 'The Full Circle sign-in service is responding too slowly. Please try again shortly.'
          : error.message };

      const signedInSession = data.session;
      if (!signedInSession) {
        return { error: 'Sign-in did not return a session. Please try again.' };
      }

      setSession(signedInSession);
      setAccountSwitchRequested(false);
      const cached = readCachedIdentity(signedInSession.user.id);
      if (cached) {
        applyIdentity(cached.profile, cached.roleAssignment, false);
      } else {
        profileRef.current = null;
        setProfile(null);
        setRoleAssignment(null);
      }
      // Once authenticated, open the saved dashboard or the profile-recovery
      // screen immediately. A delayed profile must not undo a valid sign-in.
      void waitFor(loadProfile(signedInSession.user.id), 28_000, 'Profile loading')
        .catch((error) => console.warn('Signed-in profile is reconnecting:', error));
      return { error: null };
    } catch (signInError) {
      console.warn('Mobile sign-in could not complete:', signInError);
      const message = signInError instanceof Error ? signInError.message : '';
      return {
        error: /timed out/i.test(message)
          ? 'The Full Circle sign-in service is responding too slowly. Please try again shortly.'
          : 'Your account could not finish signing in. Please try again.',
      };
    } finally {
      authOperationRef.current = false;
      setLoading(false);
    }
  }, [applyIdentity, loadProfile, setSession]);

  const resendConfirmation = useCallback(async (email: string) => {
    if (supabaseConfigError) return { error: supabaseConfigError };
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return { error: 'Enter a valid email address to receive a new confirmation link.' };
    }
    try {
      const { error } = await waitFor(supabase.auth.resend({
        type: 'signup',
        email: normalizedEmail,
        options: { emailRedirectTo: emailConfirmationRedirectUrl() },
      }), 15_000, 'Confirmation email');
      if (error) {
        return { error: /rate.limit|too many/i.test(`${error.code || ''} ${error.message}`)
          ? 'Please wait a moment before requesting another confirmation link.'
          : 'We could not send a new confirmation link right now. Please try again.' };
      }
      return { error: null };
    } catch (error) {
      console.warn('Confirmation email could not be sent:', error);
      return { error: 'The connection interrupted the confirmation email. Please try again.' };
    }
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, displayName: string, role: Role, matricule?: string) => {
      if (supabaseConfigError) return { error: supabaseConfigError };

      authOperationRef.current = true;
      authRevisionRef.current += 1;
      const normalizedEmail = email.trim().toLowerCase();
      const trimmedDisplayName = displayName.trim();

      const finishPlatformSetup = async (userId: string) => {
        try {
          const { error: rpcError } = await waitFor(
            Promise.resolve(
              supabase.rpc('complete_signup', {
                p_display_name: trimmedDisplayName,
                p_role: role,
                p_matricule: matricule || null,
              }),
            ),
            20_000,
            'Account setup',
          );
          if (rpcError) {
            // get_my_app_bootstrap is also allowed to create/repair the signed-in
            // person's profile and first cadet role. Use that authoritative path
            // before declaring a successfully authenticated signup a failure.
            console.warn('Primary account setup failed; trying profile bootstrap:', rpcError);
          }

          await waitFor(loadProfile(userId), 15_000, 'Profile loading');
          if (profileRef.current?.id === userId) return null;
          return rpcError?.message || 'Your profile could not be prepared.';
        } catch (setupError) {
          const message = setupError instanceof Error ? setupError.message : '';
          return /timed out/i.test(message)
            ? 'The connection took too long while preparing your profile. Please try again.'
            : 'Your profile could not be prepared. Please try again.';
        }
      };

      const signInAndFinishSetup = async () => {
        const { data: signInData, error: signInError } = await waitFor(
          supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password,
          }),
          20_000,
          'Account sign-in',
        );
        if (signInError) {
          if (/email not confirmed|confirm your email/i.test(signInError.message)) {
            const resend = await resendConfirmation(normalizedEmail);
            return {
              error: null,
              notice: resend.error
                ? 'Your account still needs email confirmation. The new link could not be sent; enter your email and tap Resend Confirmation.'
                : 'Your account still needs email confirmation. We sent a new link; open the newest email, then sign in.',
            };
          }
          return {
            error: 'This email already has an account, but that password did not match. Please use the original password on Sign In, or reset the password.',
          };
        }

        const userId = signInData.user?.id || signInData.session?.user.id;
        if (userId) {
          const setupError = await finishPlatformSetup(userId);
          if (setupError) return { error: `Signed in, but setup failed: ${setupError}` };
        }

        if (!signInData.session) return { error: 'Your account could not open a session. Please use Sign In and try again.' };
        setSession(signInData.session);
        return { error: null };
      };

      try {
        const { data, error } = await waitFor(
          supabase.auth.signUp({
            email: normalizedEmail,
            password,
            options: {
              data: { display_name: trimmedDisplayName },
              emailRedirectTo: emailConfirmationRedirectUrl(),
            },
          }),
          20_000,
          'Account creation',
        );
        if (error) {
          if (/already registered|already exists|already been registered/i.test(error.message)) {
            return await signInAndFinishSetup();
          }
          return { error: error.message };
        }

        // Supabase can conceal an existing address by returning a user with no
        // identities. Try the supplied password so the person receives a clear
        // existing-account message instead of an apparently inactive button.
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          return await signInAndFinishSetup();
        }

        if (data.user) {
          if (!data.session) {
            return {
              error: null,
              notice: 'Your account was created. Check your email to confirm it, then return here and sign in.',
            };
          }

          const setupError = await finishPlatformSetup(data.user.id);
          if (setupError) return { error: `Account created, but setup failed: ${setupError}` };
          setSession(data.session);
          return { error: null };
        }

        return { error: 'Account creation did not finish. Please try again.' };
      } catch (signUpError) {
        console.warn('Account creation could not complete:', signUpError);
        const message = signUpError instanceof Error ? signUpError.message : '';
        return {
          error: /timed out/i.test(message)
            ? 'The connection took too long. Check your internet connection and try again.'
            : 'Your account could not be created. Please try again.',
        };
      } finally {
        authOperationRef.current = false;
      }
    },
    [loadProfile, resendConfirmation, setSession],
  );

  const signOut = useCallback(async () => {
    if (authOperationRef.current) return;
    setAccountSwitchRequested(false);
    clearRecentAccountEmails();
    authOperationRef.current = true;
    authRevisionRef.current += 1;
    setLoading(false);
    setSession(null);
    profileRef.current = null;
    setProfile(null);
    setRoleAssignment(null);

    if (supabaseConfigError) {
      authOperationRef.current = false;
      return;
    }

    try {
      await Promise.race([
        supabase.auth.signOut({ scope: 'local' }),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch (error) {
      console.warn('Sign out failed after local session was cleared:', error);
    } finally {
      clearLocalAuthStorage();
      authOperationRef.current = false;
      setLoading(false);
    }
  }, [setSession]);

  const refreshProfile = useCallback(async () => {
    if (session) await loadProfile(session.user.id);
  }, [session, loadProfile]);

  const role = roleAssignment?.role || null;

  return (
    <AuthContext.Provider
      value={{ session, profile, role, roleAssignment, configError: supabaseConfigError, loading, confirmationFeedback, signIn, signUp, resendConfirmation, signOut, accountSwitchRequested, beginAccountSwitch, cancelAccountSwitch, refreshProfile }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
