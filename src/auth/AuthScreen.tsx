import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { AnalyticsSettingsButton } from '../AnalyticsSettingsButton';
import { startAuthParticles } from './authParticles';
import { requestPasswordReset, updatePassword } from './session';
import './auth.css';

interface Credentials {
  email: string;
  password: string;
}

interface SignupInput extends Credentials {
  name: string;
  phone: string;
}

interface AuthScreenProps {
  signIn: (input: Credentials) => Promise<void>;
  signUp: (input: SignupInput) => Promise<'authenticated' | 'verification-required'>;
  signInWithGoogle: () => Promise<void>;
  notice?: string;
  onPasswordUpdated?: () => void;
  cancelRecovery?: () => Promise<void>;
}

type AuthMode = 'login' | 'signup' | 'forgot' | 'reset';
type AuthAction = AuthMode | 'google';
type Feedback =
  | { kind: 'idle' }
  | { kind: 'pending'; action: AuthAction }
  | { kind: 'error'; message: string }
  | { kind: 'sent' }
  | { kind: 'verification' };

function textField(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}

function authError(error: unknown, fallback: string): Feedback {
  return { kind: 'error', message: error instanceof Error && error.message ? error.message : fallback };
}

interface AuthInputProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
}

function AuthInput({ id, label, ...props }: AuthInputProps) {
  return (
    <div className="auth-input-group">
      <label htmlFor={id}>{label}</label>
      <input id={id} {...props} required />
    </div>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

export function AuthScreen({ signIn, signUp, signInWithGoogle, notice, onPasswordUpdated, cancelRecovery }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(onPasswordUpdated ? 'reset' : 'login');
  const [feedback, setFeedback] = useState<Feedback>({ kind: 'idle' });
  const confirmation = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (feedback.kind === 'sent') confirmation.current?.focus();
  }, [feedback.kind]);
  const screen = useRef<HTMLElement>(null);
  const layout = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const artwork = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const formPane = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!layout.current || !canvas.current || !artwork.current || !toggle.current) return;
    return startAuthParticles({
      layout: layout.current,
      canvas: canvas.current,
      artwork: artwork.current,
      toggle: toggle.current,
      focusFallback: () => formPane.current
        ?.querySelector<HTMLInputElement>('form:not([hidden]) input')
        ?.focus({ preventScroll: true }),
    });
  }, []);

  useEffect(() => {
    screen.current?.scrollTo({ top: 0, behavior: 'instant' });
    formPane.current?.querySelector<HTMLInputElement>('form:not([hidden]) input')
      ?.focus({ preventScroll: true });
  }, [mode]);

  const [intro, setIntro] = useState(() => {
    try { return !localStorage.getItem('aetheria.intro.v1'); }
    catch { return true; }
  });
  const isLogin = mode === 'login';
  const pending = feedback.kind === 'pending' ? feedback.action : null;
  const formError = feedback.kind === 'error' ? feedback.message : '';

  async function submitRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (mode !== 'forgot' && mode !== 'reset')) return;
    const data = new FormData(event.currentTarget);
    setFeedback({ kind: 'pending', action: mode });
    try {
      if (mode === 'forgot') {
        await requestPasswordReset(textField(data, 'email'));
        setFeedback({ kind: 'sent' });
        return;
      }
      const password = textField(data, 'password');
      if (password !== textField(data, 'confirm')) {
        setFeedback({ kind: 'error', message: 'Passwords do not match.' });
        return;
      }
      await updatePassword(password);
      onPasswordUpdated?.();
    } catch (error) {
      setFeedback(authError(error, 'Password recovery failed. Please try again.'));
    }
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const email = textField(data, 'email').trim();
    const password = textField(data, 'password');
    if (!email || !password) {
      setFeedback({ kind: 'error', message: 'Please enter both email and password.' });
      return;
    }
    if (!form.checkValidity()) {
      setFeedback({ kind: 'error', message: 'Enter a valid email address.' });
      return;
    }

    setFeedback({ kind: 'pending', action: 'login' });
    try {
      await signIn({ email, password });
      setFeedback({ kind: 'idle' });
    } catch (error) {
      setFeedback(authError(error, 'Login failed. Please try again.'));
    }
  }

  async function submitSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = textField(data, 'name').trim();
    const email = textField(data, 'email').trim();
    const rawPhone = textField(data, 'phone').trim();
    const password = textField(data, 'password');
    if (!name || !email || !rawPhone || !password) {
      setFeedback({ kind: 'error', message: 'All fields are required.' });
      return;
    }
    const phone = rawPhone.replace(/[\s().-]/g, '');
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      setFeedback({ kind: 'error', message: 'Enter a valid mobile number with country code, for example +919876543210.' });
      return;
    }
    if (password.length < 6) {
      setFeedback({ kind: 'error', message: 'Password must be at least 6 characters.' });
      return;
    }
    if (!form.checkValidity()) {
      setFeedback({ kind: 'error', message: 'Enter a valid email address.' });
      return;
    }

    setFeedback({ kind: 'pending', action: 'signup' });
    try {
      const result = await signUp({ name, email, phone, password });
      form.reset();
      if (result === 'verification-required') {
        setMode('login');
        setFeedback({ kind: 'verification' });
        return;
      }
      setFeedback({ kind: 'idle' });
    } catch (error) {
      setFeedback(authError(error, 'Sign up failed. Please try again.'));
    }
  }

  async function continueWithGoogle() {
    if (pending) return;
    setFeedback({ kind: 'pending', action: 'google' });
    try {
      await signInWithGoogle();
      setFeedback({ kind: 'idle' });
    } catch (error) {
      setFeedback(authError(error, 'Google Sign-In failed. Please try again.'));
    }
  }

  return (
    <main className="aetheria-auth-screen" id="auth-gate" ref={screen} data-mode={mode} aria-labelledby="auth-dynamic-title">
      <div className="auth-split-layout" id="auth-split-layout" ref={layout}>
        <canvas className="auth-constellation" ref={canvas} aria-hidden="true" />
        <div className="auth-brand">Aetheria AI</div>
        <div className="auth-artwork" ref={artwork} aria-hidden="true">
          <svg className="auth-star-fallback" viewBox="-1.08 -1.08 2.16 2.16">
            <circle r=".60" fill="none" stroke="currentColor" strokeWidth=".008" />
            <path fill="currentColor" d="M0 -.98 C-.04 -.24 -.24 -.04 -.98 0 C-.24 .04 -.04 .24 0 .98 C.04 .24 .24 .04 .98 0 C.24 -.04 .04 -.24 0 -.98Z" />
          </svg>
        </div>

        <section className="auth-form-pane" ref={formPane} aria-labelledby="auth-dynamic-title">
          <h1 id="auth-dynamic-title" key={mode}>{({ login: 'Sign in', signup: 'Sign up', forgot: 'Reset password', reset: 'New password' })[mode]}</h1>
          <p tabIndex={-1} ref={confirmation} id="auth-signup-status" className="auth-status" role="status">
            {feedback.kind === 'sent' && 'If an account exists, open the link in your email in this browser.'}
            {feedback.kind === 'verification' ? 'Check your email to verify your account.' : ''}
          </p>
          {isLogin && intro && !notice && <aside className="auth-intro">
            <span>Ask a question, build a website or make a video with Aetheria.</span>
            <button type="button" aria-label="Dismiss introduction" onClick={() => {
              setIntro(false);
              try { localStorage.setItem('aetheria.intro.v1', 'seen'); }
              catch { console.warn('Could not remember the introduction dismissal.'); }
            }}>×</button>
          </aside>}
          {notice && isLogin && <p className="auth-notice" role="alert">{notice}</p>}

          <form
            className={isLogin && formError ? 'auth-form-panel is-error' : 'auth-form-panel'}
            id="auth-panel-login"
            aria-describedby={isLogin && formError ? 'auth-login-error' : undefined}
            aria-busy={pending === 'login' || pending === 'google'}
            hidden={!isLogin}
            noValidate
            onSubmit={(event) => { void submitLogin(event); }}
          >
            <AuthInput id="auth-login-email" label="Email" name="email" type="email" autoComplete="email" />
            <AuthInput id="auth-login-password" label="Password" name="password" type="password" autoComplete="current-password" />
            <div id="auth-login-error" className="auth-form-error" role="alert">{isLogin ? formError : ''}</div>
            <button className="auth-btn auth-btn-primary" id="auth-login-submit" type="submit" aria-disabled={pending !== null || undefined}>
              {pending === 'login' ? 'Signing in…' : 'Sign in'}
            </button>
            <button className="auth-btn auth-btn-google" id="auth-google-signin" type="button" aria-disabled={pending !== null || undefined} onClick={() => { void continueWithGoogle(); }}>
              <GoogleMark />
              <span>Continue with Google</span>
            </button>
          </form>

          {isLogin && <button type="button" className="auth-switch" disabled={!!pending} onClick={() => {
            setFeedback({ kind: 'idle' });
            setMode('forgot');
          }}>Forgot password?</button>}

          {(mode === 'forgot' || mode === 'reset') && feedback.kind !== 'sent' && (
            <form className="auth-form-panel" aria-busy={!!pending} onSubmit={submitRecovery}>
              {mode === 'forgot' ? (
                <AuthInput id="auth-reset-email" label="Email" name="email" type="email" autoComplete="email" />
              ) : (
                <>
                  <AuthInput id="auth-new-password" label="New password" name="password" type="password"
                    autoComplete="new-password" minLength={6} placeholder="At least 6 characters" />
                  <AuthInput id="auth-confirm-password" label="Confirm password" name="confirm" type="password"
                    autoComplete="new-password" minLength={6} />
                </>
              )}
              <div className="auth-form-error" role="alert">{formError}</div>
              <button className="auth-btn auth-btn-primary" type="submit" disabled={!!pending}>
                {mode === 'forgot' ? (pending ? 'Sending…' : 'Send reset link') : (pending ? 'Saving…' : 'Save password')}
              </button>
            </form>
          )}

          <form
            className={mode === 'signup' && formError ? 'auth-form-panel is-error' : 'auth-form-panel'}
            id="auth-panel-signup"
            aria-describedby={mode === 'signup' && formError ? 'auth-signup-error' : undefined}
            aria-busy={pending === 'signup'}
            hidden={mode !== 'signup'}
            noValidate
            onSubmit={(event) => { void submitSignup(event); }}
          >
            <AuthInput id="auth-signup-name" label="Full name" name="name" type="text" autoComplete="name" />
            <AuthInput id="auth-signup-email" label="Email" name="email" type="email" autoComplete="email" />
            <AuthInput id="auth-signup-phone" label="Mobile number" name="phone" type="tel" placeholder="+91 98765 43210" autoComplete="tel" inputMode="tel" />
            <AuthInput id="auth-signup-password" label="Password" name="password" type="password" placeholder="At least 6 characters" autoComplete="new-password" minLength={6} />
            <div id="auth-signup-error" className="auth-form-error" role="alert">{mode === 'signup' ? formError : ''}</div>
            <button className="auth-btn auth-btn-primary" id="auth-signup-submit" type="submit" aria-disabled={pending !== null || undefined}>
              {pending === 'signup' ? 'Creating account…' : 'Sign up'}
            </button>
          </form>

          <button
            type="button"
            className="auth-switch"
            id="auth-mode-switch"
            aria-disabled={pending !== null || undefined}
            onClick={() => {
              if (pending) return;
              if (mode === 'reset' && cancelRecovery) {
                setFeedback({ kind: 'pending', action: 'reset' });
                void cancelRecovery().catch(error => setFeedback(authError(error, 'Could not sign out.')));
                return;
              }
              setMode(isLogin ? 'signup' : 'login');
              setFeedback({ kind: 'idle' });
            }}
          >
            {isLogin ? 'Create an account' : 'Back to sign in'}
          </button>
          <AnalyticsSettingsButton className="auth-switch auth-analytics-settings" />
        </section>

        <button type="button" className="auth-motion-toggle" ref={toggle} aria-label="Pause particle animation" hidden>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
            <path className="auth-motion-pause" d="M9 5v14m6-14v14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path className="auth-motion-play" d="m8 5 11 7-11 7z" fill="currentColor" />
          </svg>
        </button>
      </div>
    </main>
  );
}
