import React, { useEffect, useState } from 'react';
import { ArrowRight, Lock, ShieldCheck } from 'lucide-react';
import { Button, Card, FormField, Input, PasswordInput } from '../components/ui/Primitives';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { googleSignIn } from '../lib/googleAuth';
import { api, ApiError, setAppSessionToken } from '../services/api';

function GoogleMark() {
  return (
    <svg className="h-[18px] w-[18px] shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="var(--google-red)"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="var(--google-blue)"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="var(--google-yellow)"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="var(--google-green)"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function formatGoogleAuthError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Google sign-in failed. Please try again.';
}

export function LoginPage({ resetToken }: { resetToken?: string | null }) {
  const { refreshSession } = useAuth();
  const { pushToast } = useToast();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleLoginEnabled, setGoogleLoginEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmingReset, setConfirmingReset] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const activate = params.get('activate');
    if (activate) {
      try {
        window.sessionStorage.setItem('acadex_activation_token', activate);
      } catch {
        // ignore storage errors
      }
      window.history.replaceState({}, '', '/login');
    }
    api
      .get<{ googleLoginEnabled: boolean }>('/api/auth/config')
      .then((cfg) => setGoogleLoginEnabled(Boolean(cfg.googleLoginEnabled)))
      .catch(() => setGoogleLoginEnabled(true));
  }, []);

  async function handleGoogleLogin() {
    setError('');
    setGoogleLoading(true);
    try {
      const { accessToken } = await googleSignIn();
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          accessToken,
          subdomain: subdomain.trim(),
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        sessionToken?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'Google sign-in could not be verified.');
      }

      if (payload.sessionToken) {
        setAppSessionToken(payload.sessionToken);
      }

      await refreshSession();
    } catch (err) {
      setError(formatGoogleAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!identifier.trim() || !password) {
      setError('Please enter your email or username and password.');
      return;
    }
    setSubmitting(true);
    try {
      let activationToken: string | undefined;
      try {
        activationToken = window.sessionStorage.getItem('acadex_activation_token') || undefined;
      } catch {
        activationToken = undefined;
      }
      const res = await api.post<{ sessionToken?: string }>('/api/auth/login', {
        identifier: identifier.trim(),
        password,
        subdomain: subdomain.trim(),
        ...(activationToken ? { activationToken } : {}),
      });
      if (res.sessionToken) {
        setAppSessionToken(res.sessionToken);
      }
      await refreshSession();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!resetEmail.trim()) return;
    setResetError('');
    setResetSubmitting(true);
    try {
      const res = await api.post<{ message: string }>('/api/auth/password-reset-request', {
        email: resetEmail.trim(),
      });
      pushToast({ title: 'Reset Link Sent', message: res.message, variant: 'info' });
      setResetOpen(false);
      setResetEmail('');
    } catch (err) {
      setResetError(err instanceof ApiError ? err.message : 'Unable to send reset email.');
    } finally {
      setResetSubmitting(false);
    }
  }

  async function handleConfirmReset(e: React.FormEvent) {
    e.preventDefault();
    if (!resetToken) return;
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setConfirmingReset(true);
    setError('');
    try {
      const res = await api.post<{ message: string }>('/api/auth/password-reset-confirm', {
        token: resetToken,
        password: newPassword,
      });
      pushToast({ title: 'Password Updated', message: res.message, variant: 'success' });
      window.history.replaceState({}, '', '/');
      window.location.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reset password.');
    } finally {
      setConfirmingReset(false);
    }
  }

  if (resetToken) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col justify-center px-4 py-10">
        <div className="mx-auto w-full max-w-md">
          <Card padding="p-6 sm:p-8">
            <div className="mb-6">
              <div className="flex items-center gap-2.5 mb-3">
                <img
                  src="/logo.png"
                  alt="ACADEX Logo"
                  className="h-9 w-9 shrink-0 rounded-[var(--radius-md)] object-contain bg-black p-1 shadow-sm"
                />
                <div>
                  <p className="text-sm font-semibold text-ink">ACADEX.edu</p>
                  <p className="text-xs text-ink-muted">Admin Portal Security</p>
                </div>
              </div>
              <h1 className="text-xl font-semibold text-ink">Set a new password</h1>
              <p className="mt-1 text-sm text-ink-muted">Choose a strong password for your account.</p>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-[var(--radius-md)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleConfirmReset} className="flex flex-col gap-4">
              <FormField label="New Password" htmlFor="new-pwd" required>
                <PasswordInput
                  id="new-pwd"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                />
              </FormField>
              <FormField label="Confirm Password" htmlFor="confirm-pwd" required>
                <PasswordInput
                  id="confirm-pwd"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                />
              </FormField>
              <div className="flex items-center justify-between pt-1">
                <a href="/" className="text-xs font-medium text-ink-muted hover:text-ink">
                  Back to sign in
                </a>
                <Button type="submit" loading={confirmingReset}>
                  Update Password
                </Button>
              </div>
            </form>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-md">
        <Card padding="p-6 sm:p-8">
          <div className="mb-6 flex flex-col items-center text-center">
            <img
              src="/logo_acadex.png"
              alt="ACADEX — Institution Management System"
              className="h-20 w-auto object-contain rounded-xl shadow-sm mb-3 bg-[#13294b] p-1.5"
            />
            <h1 className="text-xl font-bold text-ink tracking-tight">Sign in to ACADEX</h1>
            <p className="mt-1 text-xs text-ink-muted">
              Institution Management System · Developed by The Digital Studio
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-[var(--radius-md)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {error}
            </div>
          )}

          {/* Primary Google / Gmail Sign-In (only shown when enabled in Admin Portal security settings) */}
          {googleLoginEnabled === true && (
            <>
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={googleLoading || submitting}
                className="flex w-full items-center justify-center gap-3 h-[42px] rounded-[var(--radius-md)] border border-border-strong bg-surface px-4 text-sm font-medium text-ink shadow-[var(--shadow-xs)] hover:bg-surface-hover transition-colors duration-150 disabled:opacity-60 cursor-pointer"
              >
                <GoogleMark />
                <span>{googleLoading ? 'Signing in with Google…' : 'Sign in with Google'}</span>
              </button>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-border-hairline" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                  or use password
                </span>
                <div className="h-px flex-1 bg-border-hairline" />
              </div>
            </>
          )}

          {googleLoginEnabled === false && (
            <div className="mb-5 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3 flex items-center gap-2.5 text-xs text-ink-secondary">
              <ShieldCheck className="h-4 w-4 text-brand shrink-0" aria-hidden="true" />
              <span>Password-only security is active. Gmail sign-in is disabled for this Admin Portal.</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="flex flex-col gap-4">
            <FormField label="Academy Subdomain (blank for Super Admin)" htmlFor="login-subdomain">
              <div className="flex items-center">
                <Input
                  id="login-subdomain"
                  value={subdomain}
                  onChange={(e) => setSubdomain(e.target.value)}
                  placeholder="Optional for tenants"
                  className="rounded-r-none"
                />
                <span className="inline-flex items-center h-[40px] px-3 rounded-r-[var(--radius-md)] border border-l-0 border-border-hairline bg-surface-subtle text-xs text-ink-muted whitespace-nowrap">
                  .acadex.app
                </span>
              </div>
            </FormField>

            <FormField label="Email or Username" htmlFor="login-identifier" required>
              <Input
                id="login-identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Authorized admin email or username"
              />
            </FormField>

            <FormField label="Password" htmlFor="login-password" required>
              <PasswordInput
                id="login-password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
              />
            </FormField>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  setResetError('');
                  setResetOpen(true);
                }}
                className="text-xs font-medium text-brand hover:underline"
              >
                Forgot password?
              </button>
              <Button type="submit" loading={submitting} disabled={googleLoading}>
                Sign in
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </form>

          <div className="mt-6 pt-4 border-t border-border-hairline flex items-center gap-2 text-xs text-ink-muted">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Tenant access is isolated per workspace and requires Super Admin approval after invitation.</span>
          </div>
        </Card>
      </div>

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Reset Password"
        subtitle="Enter your registered administrator email address."
        size="sm"
      >
        <form onSubmit={handleResetRequest} className="flex flex-col gap-4">
          {resetError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {resetError}
            </div>
          )}
          <FormField label="Email Address" htmlFor="reset-email" required>
            <Input
              id="reset-email"
              type="email"
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder="you@gmail.com"
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={resetSubmitting}>
              Send Reset Link
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
