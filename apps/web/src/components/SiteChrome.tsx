'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';

export function SiteChrome({ children }: { children: ReactNode }) {
  const { status, profileError, refreshProfile, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const handleSignOut = async () => {
    setMenuOpen(false);
    await signOut();
    router.replace('/');
  };

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await refreshProfile();
    } finally {
      setRetrying(false);
    }
  };

  const isGuest = status === 'loading' || status === 'unauthenticated';
  const isOnboardingRequired = status === 'onboarding_required';
  const isOnboarded = status === 'onboarded';
  const isLanding = pathname === '/';

  return (
    <div className="page-shell page-shell--glass">
      <header className="masthead">
        <div className="container">
          <nav className="nav" aria-label="Primary navigation">
            <Link href="/" className="brand-mark">
              Digital Twin
            </Link>

            <button
              type="button"
              className="nav-toggle"
              aria-expanded={menuOpen}
              aria-controls="primary-navigation"
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              {menuOpen ? 'Close' : 'Menu'}
            </button>

            <div
              id="primary-navigation"
              className={`nav-links${menuOpen ? ' is-open' : ''}`}
            >
              {isGuest && (
                <>
                  <Link
                    href="/login"
                    className={pathname === '/login' ? 'nav-active' : undefined}
                  >
                    Login
                  </Link>
                  <Link
                    href="/signup"
                    className={pathname === '/signup' ? 'nav-active' : undefined}
                  >
                    Sign Up
                  </Link>
                  <Link
                    href="/privacy"
                    className={pathname === '/privacy' ? 'nav-active' : undefined}
                  >
                    Privacy
                  </Link>
                </>
              )}

              {isOnboardingRequired && (
                <>
                  <Link
                    href="/onboarding"
                    className={pathname === '/onboarding' ? 'nav-active' : undefined}
                  >
                    Onboarding
                  </Link>
                  <Link
                    href="/dashboard"
                    className={pathname === '/dashboard' ? 'nav-active' : undefined}
                  >
                    Dashboard
                  </Link>
                  <Link
                    href="/profile"
                    className={pathname === '/profile' ? 'nav-active' : undefined}
                  >
                    Profile
                  </Link>
                  <button
                    type="button"
                    className="nav-signout"
                    onClick={() => void handleSignOut()}
                  >
                    Sign Out
                  </button>
                </>
              )}

              {isOnboarded && (
                <>
                  <Link
                    href="/dashboard"
                    className={pathname === '/dashboard' ? 'nav-active' : undefined}
                  >
                    Dashboard
                  </Link>
                  <Link
                    href="/profile"
                    className={pathname === '/profile' ? 'nav-active' : undefined}
                  >
                    Profile
                  </Link>
                  <button
                    type="button"
                    className="nav-signout"
                    onClick={() => void handleSignOut()}
                  >
                    Sign Out
                  </button>
                </>
              )}
            </div>
          </nav>
        </div>
      </header>

      {profileError && (
        <div className="retry-banner" role="alert">
          <div className="container retry-banner-inner">
            <span className="body-lg">{profileError}</span>
            <div className="cta-row">
              <button
                type="button"
                className="btn-sm-outline"
                disabled={retrying}
                onClick={() => void handleRetry()}
              >
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
              <button
                type="button"
                className="btn-sm-outline"
                onClick={() => void handleSignOut()}
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {!isLanding && (
        <div className="app-ambient" aria-hidden="true">
          <div className="lp-orb lp-orb--glow-left" />
          <div className="lp-orb lp-orb--chrome-lg" />
          <div className="lp-orb lp-orb--ring app-orb--ring" />
          <div className="lp-orb lp-orb--lower" />
        </div>
      )}

      <main className="main-content">{children}</main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <span className="footer-brand">Digital Twin — Intentional Social Craft</span>
          <div className="footer-links">
            {isGuest && (
              <>
                <Link href="/login">Login</Link>
                <Link href="/signup">Sign Up</Link>
                <Link href="/privacy">Privacy</Link>
              </>
            )}
            {isOnboardingRequired && (
              <>
                <Link href="/onboarding">Onboarding</Link>
                <Link href="/dashboard">Dashboard</Link>
                <Link href="/profile">Profile</Link>
                <Link href="/privacy">Privacy</Link>
              </>
            )}
            {isOnboarded && (
              <>
                <Link href="/dashboard">Dashboard</Link>
                <Link href="/profile">Profile</Link>
                <Link href="/privacy">Privacy</Link>
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
