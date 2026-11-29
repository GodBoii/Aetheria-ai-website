import { authService } from './auth-service.js';
import { supabase } from './supabase-client.js';

class AuthGate {
  constructor() {
    this.root = null;
    this.state = 'loading';
    this.googlePending = false;
    this.completed = false;
    this.unsubscribeAuth = null;
    this.stopConstellation = null;
  }

  async init() {
    this.completed = false;
    this.render();
    this.setMode('loading');

    if (!this.unsubscribeAuth) {
      this.unsubscribeAuth = authService.onAuthChange((user) => {
        if (user) this.completeAuth();
      });
    }

    const initialized = await authService.init();
    if (initialized && authService.isAuthenticated()) {
      this.completeAuth();
      return;
    }

    requestAnimationFrame(() => this.setMode('login'));
    requestAnimationFrame(() => {
      const parameters = new URLSearchParams(window.location.search);
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const callbackError = parameters.get('error_description') || fragment.get('error_description');
      if (authService.lastError || callbackError) {
        this.setText('#auth-error-msg', callbackError || authService.lastError.message || 'Sign-in failed. Please try again.');
        if (callbackError) window.history.replaceState({}, '', window.location.pathname);
      }
    });
  }

  reinit() {
    this.completed = false;
    this.render();
    this.root.classList.remove('hidden');
    this.setMode('loading');
    requestAnimationFrame(() => this.setMode('login'));
  }

  completeAuth() {
    if (this.completed) return;
    this.completed = true;
    this.stopConstellation?.();
    this.stopConstellation = null;

    if (this.root) {
      this.root.classList.add('hidden');
      window.setTimeout(() => {
        this.root?.remove();
        this.root = null;
      }, 520);
    }

    window.dispatchEvent(new CustomEvent('auth-gate:authenticated'));
  }

  setMode(mode) {
    if (!this.root) return;
    this.state = mode;

    const loadingOverlay = this.root.querySelector('.auth-loading-overlay');
    loadingOverlay?.classList.toggle('hidden', mode !== 'loading');
    if (mode === 'loading') return;

    const isSignup = mode === 'signup';
    this.root.querySelector('.auth-glass-card')?.setAttribute('data-mode', mode);
    this.root.querySelector('#auth-name-field')?.classList.toggle('hidden', !isSignup);
    this.root.querySelector('#auth-phone-field')?.classList.toggle('hidden', !isSignup);
    this.root.querySelector('#auth-name')?.toggleAttribute('required', isSignup);
    this.root.querySelector('#auth-phone')?.toggleAttribute('required', isSignup);
    this.setText('.auth-header h2', isSignup ? 'Create an account' : 'Welcome back');
    this.setText('.auth-header p', isSignup ? 'Begin your Aetheria workspace.' : 'Access your workspace.');
    this.setText('#auth-submit-label', isSignup ? 'Sign up' : 'Sign in');
    this.setText('#auth-footer-copy', isSignup ? 'Already have an account?' : "Don't have an account?");
    this.setText('#auth-toggle-mode', isSignup ? 'Sign in' : 'Sign up');
    this.setText('#auth-error-msg', '');
    if (!this.stopConstellation) void this.startConstellation(this.root);
  }

  async startConstellation(root) {
    try {
      const { mountAuthConstellation } = await import('./auth-constellation.js');
      if (this.completed || this.root !== root || this.stopConstellation) return;
      this.stopConstellation = mountAuthConstellation(
        root.querySelector('.auth-sky'),
        root.querySelector('.auth-mark'),
        root.querySelector('.auth-split-layout'),
      );
    } catch (error) {
      console.warn('[AuthGate] Using static constellation:', error);
    }
  }

  setText(selector, value) {
    const element = this.root?.querySelector(selector);
    if (element) element.textContent = value;
  }

  async handleSubmit(event) {
    event.preventDefault();

    const email = this.root.querySelector('#auth-email').value.trim();
    const password = this.root.querySelector('#auth-password').value;
    const name = this.root.querySelector('#auth-name').value.trim();
    const phoneNumber = this.root.querySelector('#auth-phone').value.trim();
    const errorMsg = this.root.querySelector('#auth-error-msg');
    const submitBtn = this.root.querySelector('#auth-submit-btn');

    errorMsg.textContent = '';
    submitBtn.disabled = true;

    try {
      if (this.state === 'signup' && !name) {
        errorMsg.textContent = 'Name is required for sign up.';
        return;
      }

      if (this.state === 'signup' && !phoneNumber) {
        errorMsg.textContent = 'Mobile number is required for sign up.';
        return;
      }

      const result = this.state === 'signup'
        ? await authService.signUp(email, password, name, phoneNumber)
        : await authService.signIn(email, password);

      if (!result.success) {
        errorMsg.textContent = result.error || 'Authentication failed.';
        return;
      }

      const { data } = await supabase.auth.getSession();
      if (data.session) {
        this.completeAuth();
      } else if (this.state === 'signup') {
        this.setMode('login');
        errorMsg.textContent = 'Signup successful. Please check your email, then sign in.';
      } else {
        errorMsg.textContent = 'Sign-in did not create a session. Please try again.';
      }
    } catch (error) {
      console.error('[AuthGate] Form auth failed:', error);
      errorMsg.textContent = error.message || 'An unexpected error occurred.';
    } finally {
      submitBtn.disabled = false;
    }
  }

  async handleGoogleLogin() {
    if (this.googlePending) return;
    this.googlePending = true;
    const errorMsg = this.root.querySelector('#auth-error-msg');
    const googleBtn = this.root.querySelector('#auth-google-btn');
    errorMsg.textContent = '';
    googleBtn.disabled = true;

    try {
      await authService.signInWithGoogle();
    } catch (error) {
      console.error('[AuthGate] Google auth failed:', error);
      errorMsg.textContent = error.message || 'Google sign-in could not start. Please try again.';
    } finally {
      googleBtn.disabled = false;
      this.googlePending = false;
    }
  }

  render() {
    if (this.root) return;

    this.root = document.createElement('div');
    this.root.id = 'auth-gate-root';
    this.root.innerHTML = `
      <canvas class="auth-sky" aria-hidden="true"></canvas>
      <div class="auth-split-layout">
        <section class="auth-illustration-pane" aria-labelledby="auth-brand">
          <svg class="auth-mark" viewBox="-1.1 -1.1 2.2 2.2" aria-hidden="true" focusable="false">
            <circle cx="0" cy="0" r=".60" />
            <path d="M0 -.98 C-.04 -.24 -.24 -.04 -.98 0 C-.24 .04 -.04 .24 0 .98 C.04 .24 .24 .04 .98 0 C.24 -.04 .04 -.24 0 -.98Z" />
          </svg>
          <h1 id="auth-brand">Aetheria AI</h1>
        </section>
        <section class="auth-form-pane" aria-label="Authentication">
          <div class="auth-loading-overlay">
            <div class="auth-spinner" aria-hidden="true"></div>
            <p>Initializing secure connection...</p>
          </div>
          <div class="auth-glass-card" data-mode="login">
            <div class="auth-header">
              <h2>Welcome back</h2>
              <p>Access your workspace.</p>
            </div>
            <form class="auth-form" id="auth-main-form">
              <div class="auth-input-group hidden" id="auth-name-field">
                <label for="auth-name">Full name</label>
                <input type="text" id="auth-name" autocomplete="name" placeholder="Your name">
              </div>
              <div class="auth-input-group hidden" id="auth-phone-field">
                <label for="auth-phone">Mobile number</label>
                <input type="tel" id="auth-phone" autocomplete="tel" inputmode="tel" placeholder="+919876543210">
              </div>
              <div class="auth-input-group">
                <label for="auth-email">Email</label>
                <input type="email" id="auth-email" autocomplete="email" placeholder="you@example.com" required>
              </div>
              <div class="auth-input-group">
                <label for="auth-password">Password</label>
                <input type="password" id="auth-password" autocomplete="current-password" placeholder="Password" required>
              </div>
              <div class="auth-error" id="auth-error-msg" aria-live="polite"></div>
              <button type="submit" class="auth-btn auth-btn-primary" id="auth-submit-btn">
                <span id="auth-submit-label">Sign in</span>
              </button>
            </form>
            <div class="auth-divider">or continue with</div>
            <button class="auth-btn auth-btn-google" id="auth-google-btn" type="button">
              <svg class="auth-google-mark" viewBox="0 0 48 48" width="24" height="24" aria-hidden="true" focusable="false">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.22 5.48-4.73 7.18l7.73 6C44.45 38.02 46.98 31.87 46.98 24.55Z"/>
                <path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a24.06 24.06 0 0 0 0 21.56l7.98-6.19Z"/>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/>
              </svg>
              <span class="auth-google-label">Google</span>
            </button>
            <div class="auth-footer">
              <span id="auth-footer-copy">Don't have an account?</span>
              <button id="auth-toggle-mode" type="button">Sign up</button>
            </div>
          </div>
        </section>
      </div>
    `;

    document.body.appendChild(this.root);
    this.root.querySelector('#auth-main-form').addEventListener('submit', (event) => this.handleSubmit(event));
    this.root.querySelector('#auth-toggle-mode').addEventListener('click', () => {
      this.setMode(this.state === 'login' ? 'signup' : 'login');
    });
    this.root.querySelector('#auth-google-btn').addEventListener('click', () => this.handleGoogleLogin());
  }
}

export const authGate = new AuthGate();
