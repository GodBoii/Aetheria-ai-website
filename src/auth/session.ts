import { createClient } from '@supabase/supabase-js';
import { supabaseSettings } from '../runtime-config';

function authFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(`${supabaseSettings.url}/auth/`)) return fetch(input, init);

  const timeout = AbortSignal.timeout(15_000);
  const upstream = init?.signal ?? (input instanceof Request ? input.signal : null);
  return fetch(input, { ...init, signal: upstream ? AbortSignal.any([upstream, timeout]) : timeout });
}

const isResetLink = new URLSearchParams(window.location.search).has('reset-password');

export const supabase = createClient(supabaseSettings.url, supabaseSettings.anonKey, {
  global: { fetch: authFetch },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    flowType: 'pkce',
    detectSessionInUrl: !isResetLink,
  },
});

const appUrl = () => new URL('/', window.location.origin).href;

export async function signIn({ email, password }: { email: string; password: string }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
  if (!data.session) throw new Error('Sign-in did not create a session. Please try again.');
}

export async function signUp({ name, email, phone, password }: { name: string; email: string; phone: string; password: string }) {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: { name: name.trim(), phone_number: phone },
      emailRedirectTo: appUrl(),
    },
  });
  if (error) throw error;
  return data.session ? 'authenticated' : 'verification-required';
}

export async function signInWithGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: appUrl(), queryParams: { prompt: 'select_account' } },
  });
  if (error) throw error;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}

export async function requestPasswordReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: new URL('?reset-password=1', appUrl()).href,
  });
  if (error) throw error;
}

// Exchange once, before routing to onboarding or an existing signed-in workspace.
async function openRecoveryLink() {
  const code = new URLSearchParams(window.location.search).get('code');
  window.history.replaceState(window.history.state, '', appUrl());
  if (!code) return null;
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  return error ? null : data.user.id;
}

export const recoveryLink = isResetLink ? openRecoveryLink() : undefined;

export async function cancelRecovery() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}

export async function updatePassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}
