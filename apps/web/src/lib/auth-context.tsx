'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { UserProfile } from '@digital-twin/shared';
import { getSupabaseClient } from '@/lib/supabase';

export type AuthStatus = 'loading' | 'unauthenticated' | 'onboarding_required' | 'onboarded';

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  accessToken: string | null;
  profile: UserProfile | null;
  profileError: string | null;
  refreshProfile: () => Promise<UserProfile | null>;
  setSessionTokens: (accessToken: string, refreshToken: string) => Promise<UserProfile | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const statusRef = useRef<AuthStatus>('loading');
  const accessTokenRef = useRef<string | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  const requestSeqRef = useRef(0);
  const settingSessionRef = useRef(false);
  const mountedRef = useRef(true);

  const updateStatus = useCallback((next: AuthStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const clearSessionState = useCallback(() => {
    if (!mountedRef.current) return;
    accessTokenRef.current = null;
    userRef.current = null;
    setUser(null);
    setAccessToken(null);
    setProfile(null);
    setProfileError(null);
    updateStatus('unauthenticated');
  }, [updateStatus]);

  const fetchAndResolveProfile = useCallback(
    async (token: string, fallbackUser: AuthUser | null): Promise<UserProfile | null> => {
      const seq = ++requestSeqRef.current;

      try {
        const res = await fetch('/api/backend/profile', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: 'no-store',
        });

        if (!mountedRef.current || seq !== requestSeqRef.current) {
          return null;
        }

        if (res.status === 401) {
          const sb = getSupabaseClient();
          if (sb) {
            await sb.auth.signOut().catch(() => {});
          }
          if (!mountedRef.current || seq !== requestSeqRef.current) {
            return null;
          }
          clearSessionState();
          return null;
        }

        if (!res.ok) {
          let detail = `Unable to load your profile (${res.status}).`;
          try {
            const raw = await res.text();
            if (raw) {
              const parsed = JSON.parse(raw) as { detail?: string };
              if (parsed.detail) detail = parsed.detail;
            }
          } catch {
            // Preserve fallback message
          }
          if (!mountedRef.current || seq !== requestSeqRef.current) {
            return null;
          }
          if (fallbackUser) {
            userRef.current = fallbackUser;
            setUser(fallbackUser);
          }
          accessTokenRef.current = token;
          setAccessToken(token);
          setProfileError(detail);
          return null;
        }

        const loaded = (await res.json()) as UserProfile;
        if (!mountedRef.current || seq !== requestSeqRef.current) {
          return loaded;
        }

        const resolvedUser: AuthUser = {
          id: loaded.id || fallbackUser?.id || '',
          email: loaded.email || fallbackUser?.email || '',
        };
        userRef.current = resolvedUser;
        accessTokenRef.current = token;
        setUser(resolvedUser);
        setAccessToken(token);
        setProfile(loaded);
        setProfileError(null);
        updateStatus(loaded.onboardingCompleted ? 'onboarded' : 'onboarding_required');
        return loaded;
      } catch (err) {
        if (!mountedRef.current || seq !== requestSeqRef.current) {
          return null;
        }
        if (fallbackUser) {
          userRef.current = fallbackUser;
          setUser(fallbackUser);
        }
        accessTokenRef.current = token;
        setAccessToken(token);
        const message =
          err instanceof Error && err.message
            ? `Unable to reach the profile service (${err.message}).`
            : 'Unable to reach the profile service. Please retry.';
        setProfileError(message);
        return null;
      }
    },
    [clearSessionState, updateStatus],
  );

  useEffect(() => {
    mountedRef.current = true;
    const sb = getSupabaseClient();
    if (!sb) {
      clearSessionState();
      return () => {
        mountedRef.current = false;
      };
    }

    sb.auth
      .getSession()
      .then(({ data }) => {
        if (!mountedRef.current) return;
        const session = data.session;
        if (!session?.access_token) {
          clearSessionState();
          return;
        }
        const sessionUser: AuthUser = {
          id: session.user.id,
          email: session.user.email ?? '',
        };
        userRef.current = sessionUser;
        accessTokenRef.current = session.access_token;
        setUser(sessionUser);
        setAccessToken(session.access_token);
        void fetchAndResolveProfile(session.access_token, sessionUser);
      })
      .catch(() => {
        if (!mountedRef.current) return;
        clearSessionState();
      });

    const { data: listener } = sb.auth.onAuthStateChange((event, session) => {
      if (!mountedRef.current) return;

      if (event === 'SIGNED_OUT' || !session?.access_token) {
        clearSessionState();
        return;
      }

      const sessionUser: AuthUser = {
        id: session.user.id,
        email: session.user.email ?? '',
      };
      userRef.current = sessionUser;
      accessTokenRef.current = session.access_token;
      setUser(sessionUser);
      setAccessToken(session.access_token);

      if (settingSessionRef.current) {
        return;
      }

      // Preserve any already-resolved status ('onboarding_required' / 'onboarded')
      // during background token refreshes so active forms never unmount.
      void fetchAndResolveProfile(session.access_token, sessionUser);
    });

    return () => {
      mountedRef.current = false;
      listener.subscription.unsubscribe();
    };
  }, [clearSessionState, fetchAndResolveProfile]);

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    const sb = getSupabaseClient();
    let token = accessTokenRef.current;
    let currentUser = userRef.current;

    if (sb) {
      const { data } = await sb.auth.getSession();
      if (data.session?.access_token) {
        token = data.session.access_token;
        currentUser = {
          id: data.session.user.id,
          email: data.session.user.email ?? '',
        };
        accessTokenRef.current = token;
        userRef.current = currentUser;
        setAccessToken(token);
        setUser(currentUser);
      } else {
        clearSessionState();
        return null;
      }
    }

    if (!token) {
      clearSessionState();
      return null;
    }

    return fetchAndResolveProfile(token, currentUser);
  }, [clearSessionState, fetchAndResolveProfile]);

  const setSessionTokens = useCallback(
    async (nextAccessToken: string, nextRefreshToken: string): Promise<UserProfile | null> => {
      const sb = getSupabaseClient();
      if (!sb) {
        setProfileError('Supabase client is not configured.');
        return null;
      }

      settingSessionRef.current = true;
      try {
        const { data, error } = await sb.auth.setSession({
          access_token: nextAccessToken,
          refresh_token: nextRefreshToken,
        });
        if (error) {
          throw error;
        }
        const activeToken = data.session?.access_token ?? nextAccessToken;
        const activeUser: AuthUser | null = data.user
          ? { id: data.user.id, email: data.user.email ?? '' }
          : userRef.current;
        if (activeUser) {
          userRef.current = activeUser;
          setUser(activeUser);
        }
        accessTokenRef.current = activeToken;
        setAccessToken(activeToken);
        return await fetchAndResolveProfile(activeToken, activeUser);
      } finally {
        settingSessionRef.current = false;
      }
    },
    [fetchAndResolveProfile],
  );

  const signOut = useCallback(async () => {
    const sb = getSupabaseClient();
    if (sb) {
      await sb.auth.signOut().catch(() => {});
    }
    clearSessionState();
  }, [clearSessionState]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      accessToken,
      profile,
      profileError,
      refreshProfile,
      setSessionTokens,
      signOut,
    }),
    [status, user, accessToken, profile, profileError, refreshProfile, setSessionTokens, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
