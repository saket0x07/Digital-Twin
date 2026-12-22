'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { UserProfile } from '@digital-twin/shared';
import { useAuth } from '@/lib/auth-context';
import { getSupabaseClient } from '@/lib/supabase';

function isSafeNextPath(next: string | null): next is string {
  return Boolean(next && next.startsWith('/') && !next.startsWith('//'));
}

function resolvePostLoginRoute(profile: UserProfile, nextParam: string | null): string {
  if (!profile.onboardingCompleted) {
    return '/onboarding';
  }
  if (isSafeNextPath(nextParam)) {
    if (nextParam.startsWith('/onboarding')) {
      return '/profile';
    }
    return nextParam;
  }
  return '/dashboard';
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextParam = searchParams.get('next');

  const { status, user, accessToken, profile, profileError, setSessionTokens, signOut } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [syncToken, setSyncToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState('');

  const formatSyncToken = (access: string, refresh?: string) =>
    refresh ? `${access}::${refresh}` : access;

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) {
      setSyncToken(accessToken ?? '');
      return;
    }
    sb.auth.getSession().then(({ data }) => {
      if (data.session?.access_token) {
        setSyncToken(
          formatSyncToken(data.session.access_token, data.session.refresh_token),
        );
      } else {
        setSyncToken('');
      }
    });
  }, [accessToken, status]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMsg('');
    const sb = getSupabaseClient();
    if (!sb) {
      setFormMsg('Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to sign in.');
      return;
    }

    setSubmitting(true);
    try {
      const { data, error } = await sb.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setFormMsg(error.message);
        return;
      }
      if (!data.session?.access_token || !data.session.refresh_token) {
        setFormMsg('Sign-in succeeded, but no session tokens were returned.');
        return;
      }

      setSyncToken(formatSyncToken(data.session.access_token, data.session.refresh_token));
      const resolvedProfile = await setSessionTokens(
        data.session.access_token,
        data.session.refresh_token,
      );
      if (!resolvedProfile) {
        setFormMsg('Signed in, but could not verify profile status. Use Retry above.');
        return;
      }
      router.replace(resolvePostLoginRoute(resolvedProfile, nextParam));
    } catch (err) {
      setFormMsg(
        err instanceof Error ? err.message : 'Unable to establish session. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isAuthenticated = status === 'onboarding_required' || status === 'onboarded';

  return (
    <>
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
                digitaltwin.app/login — Session &amp; Extension Sync
              </span>
              <span className="lp-pill-tag">Supabase Auth</span>
            </div>

            <div className="lp-window-body">
              <div className="split-grid">
                <div>
                  <div className="eyebrow">Account &amp; Session</div>
                  <h1 className="heading-md" style={{ marginBottom: 16 }}>
                    Sign In &amp; Extension Sync
                  </h1>
                  <p style={{ color: 'var(--neutral-2)', marginBottom: 24 }}>
                    Authenticate with your Digital Twin account to access your personal knowledge base, voice fingerprint calibration, and live X / LinkedIn reply archive.
                  </p>
                  <p className="status-note" style={{ margin: 0 }}>
                    Once signed in, copy the Extension Sync Token below or sync directly inside the hoverable extension drawer.
                  </p>
                </div>

                <div className="panel-box-alt">
              {isAuthenticated ? (
                <div>
                  <div className="eyebrow">Active Session</div>
                  <h2 className="heading-sm" style={{ marginBottom: 12 }}>
                    Signed In
                  </h2>
                  <p style={{ color: 'var(--neutral-2)', marginBottom: 24 }}>
                    Authenticated as <strong>{profile?.fullName || user?.email || 'Member'}</strong>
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
                <form onSubmit={handleSignIn}>
                  <label htmlFor="dt-login-email">Email Address</label>
                  <input
                    id="dt-login-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@domain.com"
                    required
                  />
                  <label htmlFor="dt-login-password">Password</label>
                  <input
                    id="dt-login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                  />
                  <div className="cta-row">
                    <button type="submit" disabled={submitting}>
                      {submitting ? 'Signing In…' : 'Sign In'}
                    </button>
                    <Link href="/signup" className="btn-outline">
                      Create an Account
                    </Link>
                  </div>
                </form>
              )}

              {(formMsg || (!isAuthenticated && profileError)) && (
                <div className="inline-alert" role="status">
                  {formMsg || profileError}
                </div>
              )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {isAuthenticated && syncToken && (
        <section className="band-compact band-alt band-divider">
          <div className="container">
            <div className="panel-box">
              <div className="split-grid">
                <div>
                  <div className="eyebrow">Active Credential</div>
                  <h2 className="heading-sm" style={{ marginBottom: 8 }}>
                    Extension Sync Token
                  </h2>
                  <p style={{ color: 'var(--neutral-2)', margin: 0 }}>
                    Includes refresh credentials so the hoverable overlay stays authenticated across sessions.
                  </p>
                </div>
                <div>
                  <label htmlFor="dt-sync-token">Bearer &amp; Refresh Token</label>
                  <textarea id="dt-sync-token" readOnly value={syncToken} rows={3} />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(syncToken);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? 'Copied' : 'Copy Sync Token'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <section className="band band-canvas">
          <div className="container">
            <div className="eyebrow">Account &amp; Session</div>
            <p className="body-xl" style={{ margin: 0 }}>
              Loading sign-in view…
            </p>
          </div>
        </section>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
