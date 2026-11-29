import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Lock, ShieldCheck } from 'lucide-react';
import { Button, Card, FormField, Input } from '../components/ui/Primitives';
import { api, ApiError } from '../services/api';

interface InviteVerifyData {
  valid: boolean;
  academyName?: string;
  subdomain?: string;
  invitedEmail?: string;
  expiresAt?: string;
  status?: string;
  error?: string;
}

export function InviteAcceptPage({
  token,
  onNavigateLogin,
}: {
  token: string;
  onNavigateLogin: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [invite, setInvite] = useState<InviteVerifyData | null>(null);

  const [emailInput, setEmailInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedState, setSubmittedState] = useState<{
    academyName: string;
    subdomain: string;
  } | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .get<InviteVerifyData>(`/api/invitations/verify?token=${encodeURIComponent(token)}`)
      .then((res) => {
        setInvite(res);
        if (res.invitedEmail) {
          setEmailInput(res.invitedEmail);
        }
      })
      .catch((err) => {
        if (err instanceof ApiError && err.data) {
          setInvite(err.data);
        } else {
          setInvite({ valid: false, error: 'Unable to verify invitation link.' });
        }
      })
      .finally(() => setLoading(false));
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    if (!fullName.trim()) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username.trim())) {
      setFormError('Username must be 3–32 characters (letters, numbers, dots, underscores, or hyphens).');
      return;
    }
    if (password.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<{ ok: boolean; academyName: string; subdomain: string }>(
        '/api/invitations/accept',
        {
          token,
          email: emailInput.trim(),
          fullName: fullName.trim(),
          username: username.trim(),
          password,
        }
      );
      setSubmittedState({ academyName: res.academyName, subdomain: res.subdomain });
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to submit setup request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-lg">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/favicon.png"
              alt="ACADEX"
              className="h-9 w-9 shrink-0 rounded-lg object-contain bg-[#13294b] p-1 shadow-sm"
            />
            <div>
              <p className="text-sm font-semibold text-ink">ACADEX</p>
              <p className="text-xs text-ink-muted">Institution Management System</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onNavigateLogin}>
            Back to Sign In
          </Button>
        </div>

        {loading ? (
          <Card padding="p-6">
            <div className="space-y-3">
              <div className="h-5 w-48 rounded bg-surface-subtle animate-pulse" />
              <div className="h-4 w-full rounded bg-surface-subtle animate-pulse" />
              <div className="h-10 w-full rounded bg-surface-subtle animate-pulse" />
            </div>
          </Card>
        ) : submittedState ? (
          <Card padding="p-6 sm:p-8">
            <div className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] bg-warning-soft text-warning mb-4">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-semibold text-ink">Registration Received — Confirmation Dispatched</h1>
            <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
              Your credentials for <strong>{submittedState.academyName}</strong> (
              <span className="font-mono text-xs">{submittedState.subdomain}.acadex.app</span>) have been
              submitted securely. A registration confirmation email has been dispatched to your email address.
            </p>
            <div className="mt-4 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3.5 text-xs text-ink-secondary space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-ink">
                <ShieldCheck className="h-4 w-4 text-brand" aria-hidden="true" />
                <span>Pending Super Admin Activation</span>
              </div>
              <p>
                An approval notification has been sent to the Super Admin. You will receive an activation email
                with your direct login link once your academy account is verified and approved.
              </p>
            </div>
            <div className="mt-6">
              <Button variant="secondary" onClick={onNavigateLogin}>
                Return to Sign In
              </Button>
            </div>
          </Card>
        ) : !invite?.valid ? (
          <Card padding="p-6 sm:p-8">
            <div className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] bg-danger-soft text-danger mb-4">
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-semibold text-ink">Invitation Unavailable</h1>
            <p className="mt-2 text-sm text-ink-secondary">{invite?.error || 'This link is no longer valid.'}</p>
            <div className="mt-6">
              <Button variant="secondary" onClick={onNavigateLogin}>
                Go to Sign In
              </Button>
            </div>
          </Card>
        ) : (
          <Card padding="p-6 sm:p-8">
            <p className="text-xs font-semibold text-brand">Welcome to ACADEX</p>
            <h1 className="mt-1 text-xl font-semibold text-ink">Complete your academy account setup</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Set your administrator username and password. You will receive an email confirmation upon submission.
            </p>

            <div className="mt-4 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-ink-muted">Academy</span>
                <span className="font-semibold text-ink">{invite.academyName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-ink-muted">Assigned Subdomain</span>
                <span className="font-mono text-ink">{invite.subdomain}.acadex.app</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-ink-muted">Invited Email</span>
                <span className="font-medium text-ink">{invite.invitedEmail}</span>
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="mt-4 rounded-[var(--radius-md)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
              <FormField
                label="Authorized Email Address"
                htmlFor="invite-email"
                hint="Locked to the email assigned by the Super Admin."
                required
              >
                <Input
                  id="invite-email"
                  type="email"
                  value={emailInput}
                  readOnly
                  className="bg-surface-subtle cursor-not-allowed"
                />
              </FormField>

              <FormField label="Administrator Full Name" htmlFor="invite-fullname" required>
                <Input
                  id="invite-fullname"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Dr. Nadia Kapoor"
                />
              </FormField>

              <FormField label="Choose Username" htmlFor="invite-username" required>
                <Input
                  id="invite-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. summit_director"
                />
              </FormField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Password (min 8 chars)" htmlFor="invite-password" required>
                  <Input
                    id="invite-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </FormField>
                <FormField label="Confirm Password" htmlFor="invite-confirm" required>
                  <Input
                    id="invite-confirm"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </FormField>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Single-use expiring link
                </span>
                <Button type="submit" loading={submitting}>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Submit for Approval
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
