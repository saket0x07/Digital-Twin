'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState('');

  const formatSyncToken = (access: string, refresh?: string) =>
    refresh ? `${access}::${refresh}` : access;

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      if (data.session?.access_token) {
        setToken(formatSyncToken(data.session.access_token, data.session.refresh_token));
      }
    });
  }, []);

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabaseClient();
    if (!sb) {
      setStatus('Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to sign in.');
      return;
    }
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      setStatus(error.message);
      return;
    }
    setToken(
      data.session?.access_token
        ? formatSyncToken(data.session.access_token, data.session.refresh_token)
        : '',
    );
    setStatus('Signed in. Click Copy Sync Token or Sync Session inside the Extension.');
  };

  return (
    <section className="card">
      <h2>Sign In &amp; Extension Sync</h2>
      <form onSubmit={signIn}>
        <label>Email</label>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label>Password</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button type="submit">Sign In</button>
      </form>
      {status && <p style={{ color: 'var(--muted)' }}>{status}</p>}
      {token && (
        <div style={{ marginTop: 16 }}>
          <label>Extension Sync Token (includes auto-refresh)</label>
          <textarea readOnly value={token} rows={3} />
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(token);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? 'Copied!' : 'Copy Sync Token'}
          </button>
        </div>
      )}
    </section>
  );
}
