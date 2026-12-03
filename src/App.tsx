import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { AuthScreen } from './auth/AuthScreen';
import { signIn, signInWithGoogle, signOut, signUp, supabase } from './auth/session';
import { accountRequest } from './account-api';
import type { OnboardingPreferences } from './onboarding/model';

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
  const [notice, setNotice] = useState(readCallbackError);

  useEffect(() => {
    let mounted = true;
    let receivedEvent = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION') return;
      receivedEvent = true;
      if (nextSession) setNotice(undefined);
      setSession(nextSession);
    });
    void supabase.auth.getSession().then(({ data, error }) => {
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

  if (session === undefined) return <AppLoading label="Checking your session…" />;
  if (!session) {
    return <AuthScreen signIn={signIn} signUp={signUp} signInWithGoogle={signInWithGoogle} notice={notice} />;
  }

  return <Account key={session.user.id} user={session.user} />;
}

function Account({ user }: { user: User }) {
  const [preferences, setPreferences] = useState<OnboardingPreferences | null>(null);
  const request = useCallback(
    (path: string, options: Parameters<typeof accountRequest>[2]) => accountRequest(user.id, path, options),
    [user.id],
  );
  const name = userDisplayName(user);

  return (
    <Suspense fallback={<AppLoading label="Checking your workspace…" />}>
      {preferences ? (
        <SignedInHome user={user} name={name} preferences={preferences} onPreferencesSaved={setPreferences} request={request} />
      ) : (
        <OnboardingScreen
          request={request}
          onReady={setPreferences}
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
