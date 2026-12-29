import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { AuthScreen } from './auth/AuthScreen';
import { cancelRecovery, recoveryLink, signIn, signInWithGoogle, signOut, signUp, supabase } from './auth/session';
import { deviceTransport, startDevices } from './account/account-devices.mjs';
import { applyCloudUpdate } from './account/cloud-sync';
import { version } from '../package.json';
import { accountRequest } from './account-api';
import type { OnboardingPreferences, OnboardingSetup } from './onboarding/model';

const OnboardingScreen = lazy(() => import('./onboarding/OnboardingScreen').then(module => ({ default: module.OnboardingScreen })));
const SignedInHome = lazy(() => import('./SignedInHome').then(module => ({ default: module.SignedInHome })));

function AppLoading({ label }: { label: string }) {
  return (
    <main className="app-startup" role="status">
      <div className="app-startup-dots" aria-hidden="true"><span /><span /><span /></div>
      <span className="app-sr-only">{label}</span>
    </main>
  );
}

function readCallbackError() {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const notice = url.searchParams.get('error_description') || fragment.get('error_description');
  if (!notice) return undefined;

  for (const field of ['error', 'error_description', 'error_code']) {
    url.searchParams.delete(field);
    fragment.delete(field);
  }
  url.hash = fragment.toString();
  window.history.replaceState(window.history.state, '', url);
  return notice;
}

export function App() {
  const [session, setSession] = useState<Session | null>();
  const [checkingLink, setCheckingLink] = useState(!!recoveryLink);
  const [recoveryUser, setRecoveryUser] = useState<string>();
  const [notice, setNotice] = useState(readCallbackError);

  useEffect(() => {
    let mounted = true;
    let receivedEvent = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION') return;
      receivedEvent = true;
      if (event === 'PASSWORD_RECOVERY') setRecoveryUser(nextSession?.user.id);
      if (!nextSession) setRecoveryUser(undefined);
      if (nextSession) setNotice(undefined);
      setSession(nextSession);
    });
    async function initialSession() {
      if (recoveryLink) {
        const recovered = await recoveryLink.catch(() => null);
        if (mounted) {
          if (recovered) setRecoveryUser(recovered);
          else setNotice('This reset link is invalid or expired. Request a new link and open it in the same browser.');
          setCheckingLink(false);
        }
      }
      return supabase.auth.getSession();
    }
    void initialSession().then(({ data, error }) => {
      if (!mounted || receivedEvent) return;
      if (error) setNotice(previous => previous ?? error.message);
      setSession(data.session);
    }, (error: unknown) => {
      if (!mounted || receivedEvent) return;
      setNotice(previous => previous ?? (error instanceof Error ? error.message : 'Could not check your session.'));
      setSession(null);
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  if (checkingLink || session === undefined) return <AppLoading label="Checking your session…" />;
  const recovering = session && session.user.id === recoveryUser;
  if (!session || recovering) {
    return <AuthScreen key={recovering ? 'reset' : 'login'} signIn={signIn} signUp={signUp}
      signInWithGoogle={signInWithGoogle} notice={notice}
      onPasswordUpdated={recovering ? () => setRecoveryUser(undefined) : undefined}
      cancelRecovery={recovering ? cancelRecovery : undefined} />;
  }

  return <Account key={session.user.id} user={session.user} />;
}

function Account({ user }: { user: User }) {

  const [setup, setSetup] = useState<OnboardingSetup | null>();
  const [preferences, setPreferences] = useState<OnboardingPreferences | null>(null);
  const [firstSetup, setFirstSetup] = useState(false);
  const ready = useCallback((value: OnboardingPreferences, fresh = false) => {
    setFirstSetup(fresh);
    setPreferences(value);
  }, []);
  const request = useCallback(
    (path: string, options: Parameters<typeof accountRequest>[2]) => accountRequest(user.id, path, options),
    [user.id],
  );
  const signedIn = Boolean(preferences);
  useEffect(() => {
    if (!signedIn) return;
    return startDevices(user.id, deviceTransport(supabase), 'Web', version, undefined, {
      read: (_, path, signal, options) => request(path, { ...options, signal }),
      async apply(_, key, value, signal) {
        if (key === 'preferences') {
          const { parseSetup } = await import('./onboarding/model');
          signal.throwIfAborted();
          setPreferences(parseSetup(value).preferences);
        }
        await applyCloudUpdate(key, value, signal);
      },
    });
  }, [user.id, signedIn, request]);
  const name = userDisplayName(user);

  // Start the authenticated check alongside its parser. Returning users can
  // skip downloading the onboarding screen, payment controls and styles.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function checkSetup() {
      try {
        const [payload, { parseSetup }] = await Promise.all([
          request('/api/onboarding', { signal }), import('./onboarding/model'),
        ]);
        if (signal.aborted) return;
        const result = parseSetup(payload);
        if (result.finished && result.terms.acceptedAt) ready(result.preferences);
        else setSetup(result);
      } catch {
        if (!signal.aborted) setSetup(null);
      }
    }
    void checkSetup();
    return () => controller.abort();
  }, [request, ready]);

  if (!preferences && setup === undefined) return <AppLoading label="Checking your workspace…" />;

  return (
    <Suspense fallback={<AppLoading label="Checking your workspace…" />}>
      {preferences ? (
        <SignedInHome firstSetup={firstSetup} user={user} name={name} preferences={preferences} onPreferencesSaved={setPreferences} request={request} />
      ) : (
        <OnboardingScreen
          initialSetup={setup}
          request={request}
          onReady={ready}
          onSignOut={signOut}
          user={{ name, email: user.email }}
          loadingContent={<AppLoading label="Checking your workspace…" />}
        />
      )}
    </Suspense>
  );
}

function userDisplayName(user: User) {
  const { name, full_name: fullName } = user.user_metadata;
  if (typeof name === 'string' && name.trim()) return name.trim();
  if (typeof fullName === 'string' && fullName.trim()) return fullName.trim();
  return user.email?.split('@')[0]?.replace(/[._-]/g, ' ').trim() || 'there';
}
