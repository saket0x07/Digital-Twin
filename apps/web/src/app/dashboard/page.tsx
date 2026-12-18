'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';

interface ActivityRow {
  id: string;
  platform: string;
  item_url: string;
  relevance_score: number;
  mode: string;
  status: string;
  created_at: string;
}

export default function DashboardPage() {
  const [logs, setLogs] = useState<ActivityRow[]>([]);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [dailyCap, setDailyCap] = useState(12);
  const [statusMsg, setStatusMsg] = useState('');
  const [extStatus, setExtStatus] = useState('');

  const connectExtension = async () => {
    const sb = getSupabaseClient();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    const session = data.session;
    if (!session?.access_token) {
      setExtStatus('Sign in first via Auth / Extension Sync.');
      return;
    }
    const extId = process.env.NEXT_PUBLIC_EXTENSION_ID;
    const chromeRuntime = (window as unknown as { chrome?: { runtime?: { sendMessage?: Function } } })
      .chrome?.runtime;
    if (extId && chromeRuntime?.sendMessage) {
      chromeRuntime.sendMessage(
        extId,
        {
          type: 'SYNC_TOKEN',
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
        },
        (res: { ok?: boolean } | undefined) => {
          setExtStatus(
            res?.ok
              ? 'Extension synced! You can switch to X or LinkedIn.'
              : 'Extension did not respond — copied sync token instead.',
          );
          if (!res?.ok) {
            void navigator.clipboard.writeText(
              `${session.access_token}::${session.refresh_token ?? ''}`,
            );
          }
        },
      );
      return;
    }
    await navigator.clipboard.writeText(`${session.access_token}::${session.refresh_token ?? ''}`);
    setExtStatus('Copied sync token to clipboard — paste into Extension Settings.');
  };

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const [{ data: profile }, { data: rows }] = await Promise.all([
        sb
          .from('profiles')
          .select('autopilot_consent_at,autopilot_daily_cap')
          .eq('id', data.user.id)
          .single(),
        sb
          .from('activity_logs')
          .select('id,platform,item_url,relevance_score,mode,status,created_at')
          .order('created_at', { ascending: false })
          .limit(25),
      ]);
      if (profile) {
        setConsentAccepted(Boolean(profile.autopilot_consent_at));
        setDailyCap(profile.autopilot_daily_cap ?? 12);
      }
      if (rows) setLogs(rows as ActivityRow[]);
    });
  }, []);

  const saveSafety = async () => {
    const sb = getSupabaseClient();
    if (!sb) {
      setStatusMsg('Configure Supabase env vars to persist Autopilot settings.');
      return;
    }
    const { data } = await sb.auth.getUser();
    if (!data.user) {
      setStatusMsg('Sign in first.');
      return;
    }
    const { error } = await sb.from('profiles').upsert({
      id: data.user.id,
      autopilot_consent_at: consentAccepted ? new Date().toISOString() : null,
      autopilot_daily_cap: dailyCap,
    });
    setStatusMsg(error ? error.message : 'Safety settings updated.');
  };

  const approvedCount = logs.filter((l) => l.status === 'approved').length;
  const editedCount = logs.filter((l) => l.status === 'edited_and_approved').length;
  const totalActed = approvedCount + editedCount;
  const oneClickRate = totalActed > 0 ? Math.round((approvedCount / totalActed) * 100) : 100;

  return (
    <div>
      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0 }}>Copilot Quality &amp; Autopilot Safeguards</h2>
          <button type="button" onClick={connectExtension}>
            Connect Chrome Extension
          </button>
        </div>
        {extStatus && <p style={{ color: 'var(--muted)' }}>{extStatus}</p>}
        <p style={{ color: 'var(--muted)' }}>
          1-Click Unedited Approval Rate: <strong>{oneClickRate}%</strong> ({totalActed} reviewed actions)
        </p>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            style={{ width: 'auto', margin: 0 }}
            checked={consentAccepted}
            onChange={(e) => setConsentAccepted(e.target.checked)}
          />
          I accept the informed consent waiver for opt-in Guarded Autopilot (score ≥ 9/10 only, 45–180s jitter).
        </label>

        <label style={{ display: 'block', marginTop: 12 }}>
          Daily Autopilot Cap ({dailyCap} actions / 24h)
        </label>
        <input
          type="range"
          min={10}
          max={15}
          value={dailyCap}
          onChange={(e) => setDailyCap(Number(e.target.value))}
        />
        <button onClick={saveSafety}>Save Safeguards</button>
        {statusMsg && <p style={{ color: 'var(--muted)' }}>{statusMsg}</p>}
      </section>

      <section className="card">
        <h2>Activity Audit Log</h2>
        {logs.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No recorded actions yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Platform</th>
                <th>Score</th>
                <th>Mode</th>
                <th>Status</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((row) => (
                <tr key={row.id}>
                  <td>{row.platform.toUpperCase()}</td>
                  <td>{row.relevance_score}/10</td>
                  <td>{row.mode}</td>
                  <td>{row.status}</td>
                  <td>{new Date(row.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
