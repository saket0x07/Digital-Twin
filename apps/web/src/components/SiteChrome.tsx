'use client';

import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';

export function SiteChrome({ children }: { children: ReactNode }) {
  const { status, profileError, refreshProfile, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('dt-theme');
      if (saved === 'light' || saved === 'dark') {
        setTheme(saved);
        document.documentElement.dataset.theme = saved;
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleTheme = (e: MouseEvent<HTMLButtonElement>) => {
    const next = theme === 'dark' ? 'light' : 'dark';
    const rect = e.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    const applyTheme = () => {
      setTheme(next);
      document.documentElement.dataset.theme = next;
      try {
        window.localStorage.setItem('dt-theme', next);
      } catch {
        // Ignore storage access errors
      }
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };

    if (!doc.startViewTransition || reduceMotion) {
      applyTheme();
      return;
    }

    const root = document.documentElement;
    const transition = doc.startViewTransition(() => {
      applyTheme();
    });

    transition.ready
      .then(() => {
        root.animate(
          [
            { clipPath: `circle(0px at ${x}px ${y}px)` },
            { clipPath: `circle(${endRadius}px at ${x}px ${y}px)` },
          ],
          {
            duration: 600,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {
        // View transition aborted; theme already applied
      });
  };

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
    <div className="page-shell page-shell--glass" data-theme={theme}>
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

              <button
                type="button"
                className="theme-toggle"
                onClick={toggleTheme}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
                title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              >
                <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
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
          <span className="footer-brand">Digital Twin · Intentional Social Craft</span>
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
