'use client';

import { useEffect, useMemo, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';

interface ProfileRow {
  email?: string | null;
  full_name?: string | null;
  networking_goals?: string | null;
  autopilot_consent_at?: string | null;
  autopilot_daily_cap?: number | null;
}

interface ActivityRow {
  id: string;
  platform: string;
  item_id?: string;
  item_url: string;
  is_dm?: boolean;
  relevance_score: number;
  mode: string;
  status: string;
  draft_text?: string | null;
  final_text?: string | null;
  search_used?: boolean;
  vision_used?: boolean;
  author_name?: string | null;
  author_handle?: string | null;
  post_text?: string | null;
  summary_bullets?: string[] | null;
  created_at: string;
  updated_at?: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  suggested: 'Suggested',
  queued: 'Suggested',
  approved: 'Posted (1-Click)',
  edited_and_approved: 'Edited & Posted',
  auto_posted: 'Auto-Posted',
  dismissed: 'Skipped',
};

function badgeClass(status: string): string {
  if (status === 'approved' || status === 'auto_posted') return 'badge badge-ok';
  if (status === 'edited_and_approved') return 'badge badge-warn';
  if (status === 'dismissed') return 'badge badge-muted';
  return 'badge';
}

export default function DashboardPage() {
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [sourceCount, setSourceCount] = useState(0);
  const [voiceSummary, setVoiceSummary] = useState<string>('');
  const [logs, setLogs] = useState<ActivityRow[]>([]);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [dailyCap, setDailyCap] = useState(12);
  const [statusMsg, setStatusMsg] = useState('');
  const [extStatus, setExtStatus] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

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
              ? 'Extension synced! Switch to X or LinkedIn to see tweet overlays.'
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
      const [{ data: prof }, { count: srcCount }, { data: voices }] = await Promise.all([
        sb
          .from('profiles')
          .select('email,full_name,networking_goals,autopilot_consent_at,autopilot_daily_cap')
          .eq('id', data.user.id)
          .single(),
        sb
          .from('knowledge_sources')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', data.user.id),
        sb
          .from('voice_fingerprints')
          .select('platform,style_ruleset')
          .eq('user_id', data.user.id)
          .limit(1),
      ]);

      if (prof) {
        const p = prof as ProfileRow;
        setProfile({ ...p, email: p.email || data.user.email });
        setConsentAccepted(Boolean(p.autopilot_consent_at));
        setDailyCap(p.autopilot_daily_cap ?? 12);
      } else {
        setProfile({ email: data.user.email });
      }
      setSourceCount(srcCount ?? 0);
      if (voices && voices[0]) {
        const rules = (voices[0].style_ruleset ?? {}) as {
          toneMarkers?: string[];
          technicalDensity?: string;
        };
        const markers = rules.toneMarkers?.slice(0, 3).join(', ') || 'configured';
        setVoiceSummary(`${markers} (${rules.technicalDensity || 'medium'} density)`);
      }

      // Rich query with fallback in case 0004_suggestion_records.sql isn't applied yet
      const richRes = await sb
        .from('activity_logs')
        .select(
          'id,platform,item_id,item_url,is_dm,relevance_score,mode,status,draft_text,final_text,search_used,vision_used,author_name,author_handle,post_text,summary_bullets,created_at,updated_at',
        )
        .order('updated_at', { ascending: false })
        .limit(100);

      if (!richRes.error && richRes.data) {
        setLogs(richRes.data as ActivityRow[]);
      } else {
        const legacyRes = await sb
          .from('activity_logs')
          .select(
            'id,platform,item_id,item_url,is_dm,relevance_score,mode,status,draft_text,final_text,search_used,vision_used,created_at',
          )
          .order('created_at', { ascending: false })
          .limit(100);
        if (legacyRes.data) setLogs(legacyRes.data as ActivityRow[]);
      }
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

  const approvedCount = logs.filter((l) => l.status === 'approved' || l.status === 'auto_posted').length;
  const editedCount = logs.filter((l) => l.status === 'edited_and_approved').length;
  const dismissedCount = logs.filter((l) => l.status === 'dismissed').length;
  const suggestedOnlyCount = logs.filter((l) => l.status === 'suggested' || l.status === 'queued').length;
  const totalActed = approvedCount + editedCount;
  const oneClickRate = totalActed > 0 ? Math.round((approvedCount / totalActed) * 100) : 100;

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((row) => {
      if (platformFilter !== 'all' && row.platform !== platformFilter) return false;
      if (statusFilter === 'suggested') {
        if (row.status !== 'suggested' && row.status !== 'queued') return false;
      } else if (statusFilter !== 'all' && row.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (row.author_name ?? '').toLowerCase().includes(q) ||
        (row.author_handle ?? '').toLowerCase().includes(q) ||
        (row.post_text ?? '').toLowerCase().includes(q) ||
        (row.draft_text ?? '').toLowerCase().includes(q) ||
        (row.final_text ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, platformFilter, statusFilter, searchQuery]);

  return (
    <div>
      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>User Profile &amp; Digital Twin Sync</h2>
            <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 13 }}>
              {profile?.full_name || profile?.email || 'Sign in to view your profile'} ·{' '}
              <strong>{sourceCount}</strong> RAG source(s) · Voice:{' '}
              <strong>{voiceSummary || 'default'}</strong>
            </p>
            {profile?.networking_goals && (
              <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 12 }}>
                Goals: {profile.networking_goals}
              </p>
            )}
          </div>
          <button type="button" onClick={connectExtension}>
            Connect Chrome Extension
          </button>
        </div>
        {extStatus && <p style={{ color: 'var(--muted)', marginTop: 8 }}>{extStatus}</p>}

        <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '14px 0' }} />

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="checkbox"
            style={{ width: 'auto', margin: 0 }}
            checked={consentAccepted}
            onChange={(e) => setConsentAccepted(e.target.checked)}
          />
          I accept the informed consent waiver for opt-in Guarded Autopilot (score ≥ 9/10 only, 45–180s jitter).
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 10, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label style={{ fontSize: 12, color: 'var(--muted)' }}>
              Daily Autopilot Cap ({dailyCap} actions / 24h)
            </label>
            <input
              type="range"
              min={10}
              max={15}
              value={dailyCap}
              onChange={(e) => setDailyCap(Number(e.target.value))}
            />
          </div>
          <button onClick={saveSafety}>Save Safeguards</button>
        </div>
        {statusMsg && <p style={{ color: 'var(--muted)' }}>{statusMsg}</p>}
      </section>

      <div className="stats-grid">
        <div className="stat-card">
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Total Records</div>
          <div className="stat-value">{logs.length}</div>
        </div>
        <div className="stat-card">
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Unacted Suggestions</div>
          <div className="stat-value">{suggestedOnlyCount}</div>
        </div>
        <div className="stat-card">
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Posted (1-Click)</div>
          <div className="stat-value">{approvedCount}</div>
        </div>
        <div className="stat-card">
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Edited &amp; Posted</div>
          <div className="stat-value">{editedCount}</div>
        </div>
        <div className="stat-card">
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Skipped</div>
          <div className="stat-value">{dismissedCount}</div>
        </div>
        <div className="stat-card">
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>1-Click Accuracy</div>
          <div className="stat-value">{oneClickRate}%</div>
        </div>
      </div>

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Per-Suggestion Profile History</h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              style={{ width: 'auto', margin: 0, padding: '6px 10px' }}
            >
              <option value="all">All Platforms</option>
              <option value="x">X</option>
              <option value="linkedin">LinkedIn</option>
            </select>
            <input
              placeholder="Search author, post, or reply..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 220, margin: 0, padding: '6px 10px' }}
            />
          </div>
        </div>

        <div className="pill-row">
          {[
            ['all', 'All'],
            ['suggested', 'Suggested'],
            ['approved', 'Posted'],
            ['edited_and_approved', 'Edited'],
            ['auto_posted', 'Autopilot'],
            ['dismissed', 'Skipped'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`pill ${statusFilter === key ? 'active' : ''}`}
              onClick={() => setStatusFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredLogs.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>
            No recorded suggestions match this filter yet. Browse X or LinkedIn with the overlay active to record suggestions.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Post &amp; Author</th>
                <th>Suggested Comment</th>
                <th>Final Posted</th>
                <th>Signal &amp; Status</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.map((row) => {
                const when = row.updated_at || row.created_at;
                return (
                  <tr key={row.id}>
                    <td style={{ maxWidth: 270, verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 600 }}>
                        {row.author_name || row.platform.toUpperCase()}{' '}
                        {row.author_handle ? (
                          <span style={{ color: 'var(--muted)', fontWeight: 400 }}>
                            {row.author_handle}
                          </span>
                        ) : null}
                      </div>
                      {row.post_text && (
                        <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 4 }}>
                          {row.post_text.slice(0, 140)}
                          {row.post_text.length > 140 ? '…' : ''}
                        </div>
                      )}
                      <a
                        href={row.item_url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ fontSize: 11, display: 'inline-block', marginTop: 4 }}
                      >
                        Open {row.platform.toUpperCase()} Post ↗
                      </a>
                    </td>
                    <td style={{ maxWidth: 260, verticalAlign: 'top' }}>
                      {row.draft_text || <span style={{ color: 'var(--muted)' }}>—</span>}
                    </td>
                    <td style={{ maxWidth: 240, verticalAlign: 'top' }}>
                      {row.final_text ? (
                        <span>{row.final_text}</span>
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>Not posted</span>
                      )}
                    </td>
                    <td style={{ verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                      <div style={{ marginBottom: 4 }}>
                        <span className="badge">{row.relevance_score}/10</span>{' '}
                        {row.search_used && <span className="badge">Search</span>}{' '}
                        {row.vision_used && <span className="badge">Vision</span>}
                      </div>
                      <span className={badgeClass(row.status)}>
                        {STATUS_LABELS[row.status] ?? row.status}
                      </span>
                    </td>
                    <td style={{ verticalAlign: 'top', fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                      {new Date(when).toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
