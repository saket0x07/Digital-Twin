'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AuthSessionResponse, AuthSignupPayload } from '@digital-twin/shared';
import { useAuth } from '@/lib/auth-context';

function extractErrorMessage(raw: string, statusCode: number): string {
  if (!raw) return `Sign up failed (${statusCode}).`;
  try {
    const parsed = JSON.parse(raw) as {
      detail?: string | Array<{ msg?: string }>;
    };
    if (typeof parsed.detail === 'string') return parsed.detail;
    if (Array.isArray(parsed.detail) && parsed.detail[0]?.msg) {
      return parsed.detail[0].msg;
    }
  } catch {
    // Fall back to plain text slice
  }
  return raw.slice(0, 200);
}

export default function SignUpPage() {
  const router = useRouter();
  const { status, user, profile, setSessionTokens, signOut } = useAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState('');

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMsg('');

    const trimmedEmail = email.trim();
    const trimmedName = fullName.trim();

    if (!trimmedEmail) {
      setFormMsg('Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setFormMsg('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setFormMsg('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: AuthSignupPayload = {
        email: trimmedEmail,
        password,
        fullName: trimmedName,
      };
      const res = await fetch('/api/backend/auth/signup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const raw = await res.text();
      if (!res.ok) {
        setFormMsg(extractErrorMessage(raw, res.status));
        return;
      }

      const data = JSON.parse(raw) as AuthSessionResponse;
      if (!data.accessToken || !data.refreshToken) {
        setFormMsg('Account created, but session tokens were missing. Please sign in.');
        return;
      }

      const resolvedProfile = await setSessionTokens(data.accessToken, data.refreshToken);
      if (!resolvedProfile) {
        setFormMsg('Account created, but profile status could not be loaded. Use Retry above.');
        return;
      }

      router.replace('/onboarding');
    } catch (err) {
      setFormMsg(
        err instanceof Error ? err.message : 'Unable to create account. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isAuthenticated = status === 'onboarding_required' || status === 'onboarded';

  return (
    <section className="band band-canvas">
      <div className="container">
        <div className="lp-glass-window">
          <div className="lp-window-bar">
            <div className="lp-dots" aria-hidden="true">
              <span className="lp-dot lp-dot--r" />
              <span className="lp-dot lp-dot--y" />
              <span className="lp-dot lp-dot--g" />
            </div>
            <span className="lp-body" style={{ fontSize: 12, letterSpacing: '0.6px', color: 'var(--neutral-1)' }}>
              digitaltwin.app/signup — Account Registration
            </span>
            <span className="lp-pill-tag">Step 01 · Auth</span>
          </div>

          <div className="lp-window-body">
            <div className="split-grid">
              <div>
                <div className="eyebrow">New Membership</div>
                <h1 className="heading-md" style={{ marginBottom: 16 }}>
                  Create Your Digital Twin Account
                </h1>
                <p style={{ color: 'var(--neutral-2)', marginBottom: 24 }}>
                  Establish a private Supabase-backed workspace to store your personal knowledge archive, voice cadence rules, and guarded X / LinkedIn reply history.
                </p>
                <p className="status-note" style={{ margin: 0 }}>
                  Once your account is created, you will walk through a brief one-time calibration before syncing your browser overlay.
                </p>
              </div>

              <div className="panel-box-alt">
            {isAuthenticated ? (
              <div>
                <div className="eyebrow">Active Session</div>
                <h2 className="heading-sm" style={{ marginBottom: 12 }}>
                  Already Signed In
                </h2>
                <p style={{ color: 'var(--neutral-2)', marginBottom: 24 }}>
                  Signed in as <strong>{profile?.fullName || user?.email || 'Member'}</strong>
                  {user?.email && profile?.fullName ? ` (${user.email})` : ''}.
                </p>
                <div className="cta-row">
                  {status === 'onboarding_required' && (
                    <Link href="/onboarding" className="btn-primary">
                      Complete Onboarding
                    </Link>
                  )}
                  <Link
                    href="/dashboard"
                    className={status === 'onboarded' ? 'btn-primary' : 'btn-outline'}
                  >
                    Open Dashboard
                  </Link>
                  {status === 'onboarded' && (
                    <Link href="/profile" className="btn-outline">
                      Manage Profile
                    </Link>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void signOut()}
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSignUp}>
                <label htmlFor="dt-signup-name">Full Name</label>
                <input
                  id="dt-signup-name"
                  type="text"
                  autoComplete="name"
                  maxLength={120}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ada Lovelace"
                />

                <label htmlFor="dt-signup-email">Email Address</label>
                <input
                  id="dt-signup-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  required
                />

                <label htmlFor="dt-signup-password">Password (minimum 8 characters)</label>
                <input
                  id="dt-signup-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />

                <label htmlFor="dt-signup-confirm">Confirm Password</label>
                <input
                  id="dt-signup-confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />

                <div className="cta-row">
                  <button type="submit" disabled={submitting}>
                    {submitting ? 'Creating Account…' : 'Create Account'}
                  </button>
                  <Link href="/login" className="btn-outline">
                    Sign In
                  </Link>
                </div>
              </form>
            )}

            {formMsg && (
              <div className="inline-alert" role="status">
                {formMsg}
              </div>
            )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
