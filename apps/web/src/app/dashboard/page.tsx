'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { getSupabaseClient } from '@/lib/supabase';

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

function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function extractTweetId(itemUrl: string | null | undefined, itemId?: string): string | null {
  if (itemUrl) {
    const match = itemUrl.match(/\/status\/(\d+)/);
    if (match) return match[1];
  }
  if (itemId && /^\d+$/.test(itemId)) return itemId;
  return null;
}

export default function DashboardPage() {
  const router = useRouter();
  const {
    status,
    user,
    accessToken,
    profile,
    profileError,
    refreshProfile,
  } = useAuth();

  const [logs, setLogs] = useState<ActivityRow[]>([]);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [dailyCap, setDailyCap] = useState(12);
  const [savingSafety, setSavingSafety] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [extStatus, setExtStatus] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [retryingSession, setRetryingSession] = useState(false);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [postingId, setPostingId] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState('');

  const logDashboardAction = async (
    row: ActivityRow,
    nextStatus: 'approved' | 'edited_and_approved' | 'dismissed',
    finalText?: string,
  ) => {
    const itemId = row.item_id || row.id;
    const safeUrl = safeHttpUrl(row.item_url) || '';
    const bullets =
      Array.isArray(row.summary_bullets) && row.summary_bullets.length === 2
        ? [row.summary_bullets[0], row.summary_bullets[1]]
        : null;

    try {
      const res = await fetch('/api/backend/agent/log-action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          platform: row.platform === 'linkedin' ? 'linkedin' : 'x',
          itemId,
          itemUrl: safeUrl,
          isDM: Boolean(row.is_dm),
          relevanceScore: Math.min(10, Math.max(1, Number(row.relevance_score) || 7)),
          mode: row.mode === 'autopilot' ? 'autopilot' : 'copilot',
          status: nextStatus,
          draftText: row.draft_text || '',
          finalText: finalText ?? null,
          searchUsed: Boolean(row.search_used),
          visionUsed: Boolean(row.vision_used),
          authorName: row.author_name || null,
          authorHandle: row.author_handle || null,
          postText: row.post_text || null,
          summaryBullets: bullets,
        }),
      });
      if (!res.ok) {
        setActionToast(`Could not update record (${res.status})`);
        return;
      }
    } catch {
      setActionToast('Backend unreachable — action opened in new tab only.');
    }

    const nowIso = new Date().toISOString();
    setLogs((prev) =>
      prev.map((item) =>
        item.id === row.id
          ? {
              ...item,
              status: nextStatus,
              final_text: finalText ?? item.final_text,
              updated_at: nowIso,
            }
          : item,
      ),
    );
  };

  const tryExtensionDirectPost = (
    row: ActivityRow,
    finalText: string,
  ): Promise<{ ok: boolean; error?: string } | null> =>
    new Promise((resolve) => {
      const requestId = `dt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = window.setTimeout(() => {
        window.removeEventListener('message', onMsg);
        resolve(null);
      }, 20000);
      const onMsg = (event: MessageEvent) => {
        if (event.source !== window) return;
        const data = event.data as {
          source?: string;
          type?: string;
          requestId?: string;
          ok?: boolean;
          error?: string;
        } | null;
        if (
          data?.source === 'dt-extension' &&
          data.type === 'DT_POST_RESULT' &&
          data.requestId === requestId
        ) {
          window.clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve({ ok: Boolean(data.ok), error: data.error });
        }
      };
      window.addEventListener('message', onMsg);
      window.postMessage(
        {
          source: 'dt-dashboard',
          type: 'DT_POST_FROM_DASHBOARD',
          requestId,
          platform: row.platform === 'linkedin' ? 'linkedin' : 'x',
          itemId: row.item_id || row.id,
          itemUrl: safeHttpUrl(row.item_url) || '',
          finalText,
        },
        '*',
      );
    });

  const handlePostFromDashboard = async (row: ActivityRow) => {
    const baseDraft = (row.draft_text ?? '').trim();
    const finalText = (draftEdits[row.id] ?? row.draft_text ?? '').trim();
    if (!finalText) return;

    setPostingId(row.id);
    setActionToast('');

    try {
      await navigator.clipboard?.writeText(finalText);
    } catch {
      // Clipboard optional
    }

    const isEdited = finalText !== baseDraft;

    // 1. Try silent direct background post via the Digital Twin Chrome extension
    if (row.platform === 'x') {
      const bridgeRes = await tryExtensionDirectPost(row, finalText);
      if (bridgeRes?.ok) {
        await logDashboardAction(row, isEdited ? 'edited_and_approved' : 'approved', finalText);
        setActionToast('✓ Posted directly to X from dashboard.');
        setPostingId(null);
        return;
      }
      if (bridgeRes && !bridgeRes.ok) {
        setActionToast(`Direct post failed (${bridgeRes.error || 'unknown'}). Opened X composer as fallback.`);
      }
    }

    // 2. Fallback: open prefilled intent composer if extension bridge isn't reloaded yet
    const safeUrl = safeHttpUrl(row.item_url);
    let targetUrl: string | null = safeUrl;
    if (row.platform === 'x') {
      const tweetId = extractTweetId(safeUrl, row.item_id);
      if (tweetId) {
        targetUrl = `https://x.com/intent/tweet?in_reply_to=${tweetId}&text=${encodeURIComponent(finalText)}`;
      }
    }

    if (targetUrl) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }

    await logDashboardAction(row, isEdited ? 'edited_and_approved' : 'approved', finalText);
    setActionToast(
      row.platform === 'x'
        ? 'Reload extension once for silent direct posting. Opened X composer as fallback.'
        : 'Copied comment to clipboard & opened LinkedIn post.',
    );
    setPostingId(null);
  };

  const handleSkipFromDashboard = async (row: ActivityRow) => {
    setPostingId(row.id);
    setActionToast('');
    await logDashboardAction(row, 'dismissed');
    setPostingId(null);
  };

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login?next=/dashboard');
    }
  }, [status, router]);

  useEffect(() => {
    if (!profile) return;
    setConsentAccepted(Boolean(profile.autopilotConsentAccepted));
    const cap = profile.autopilotDailyCap ?? 12;
    setDailyCap(Math.min(15, Math.max(10, cap)));
  }, [profile]);

  useEffect(() => {
    if (status !== 'onboarding_required' && status !== 'onboarded') return;
    const sb = getSupabaseClient();
    if (!sb) return;

    let cancelled = false;
    const loadLogs = async () => {
      const richRes = await sb
        .from('activity_logs')
        .select(
          'id,platform,item_id,item_url,is_dm,relevance_score,mode,status,draft_text,final_text,search_used,vision_used,author_name,author_handle,post_text,summary_bullets,created_at,updated_at',
        )
        .order('updated_at', { ascending: false })
        .limit(100);

      if (cancelled) return;
      if (!richRes.error && richRes.data) {
        setLogs(richRes.data as ActivityRow[]);
        return;
      }

      const legacyRes = await sb
        .from('activity_logs')
        .select(
          'id,platform,item_id,item_url,is_dm,relevance_score,mode,status,draft_text,final_text,search_used,vision_used,created_at',
        )
        .order('created_at', { ascending: false })
        .limit(100);
      if (!cancelled && legacyRes.data) {
        setLogs(legacyRes.data as ActivityRow[]);
      }
    };

    void loadLogs();
    return () => {
      cancelled = true;
    };
  }, [status, user?.id]);

  const connectExtension = async () => {
    const sb = getSupabaseClient();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    const token = data.session?.access_token || accessToken;
    const refresh = data.session?.refresh_token || '';
    if (!token) {
      setExtStatus('Sign in first via Login.');
      return;
    }

    const packed = refresh ? `${token}::${refresh}` : token;
    const extId = process.env.NEXT_PUBLIC_EXTENSION_ID;
    const chromeRuntime = (
      window as unknown as { chrome?: { runtime?: { sendMessage?: Function } } }
    ).chrome?.runtime;
    if (extId && chromeRuntime?.sendMessage) {
      chromeRuntime.sendMessage(
        extId,
        {
          type: 'SYNC_TOKEN',
          accessToken: token,
          refreshToken: refresh,
        },
        (res: { ok?: boolean } | undefined) => {
          setExtStatus(
            res?.ok
              ? 'Extension synced. Switch to X or LinkedIn to view tweet overlays.'
              : 'Extension did not respond — copied sync token instead.',
          );
          if (!res?.ok) {
            void navigator.clipboard.writeText(packed);
          }
        },
      );
      return;
    }
    await navigator.clipboard.writeText(packed);
    setExtStatus('Copied sync token to clipboard — paste into the Extension drawer.');
  };

  const saveSafety = async () => {
    setStatusMsg('');
    if (!accessToken) {
      setStatusMsg('Sign in first.');
      return;
    }

    setSavingSafety(true);
    try {
      const res = await fetch('/api/backend/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          autopilotConsentAccepted: consentAccepted,
          autopilotDailyCap: dailyCap,
        }),
      });
      const raw = await res.text();
      if (!res.ok) {
        let detail = `Failed to update safety settings (${res.status})`;
        try {
          const parsed = raw ? (JSON.parse(raw) as { detail?: string }) : {};
          if (parsed.detail) detail = parsed.detail;
        } catch {
          // Keep fallback
        }
        setStatusMsg(detail);
        return;
      }

      await refreshProfile();
      setStatusMsg('Safety settings updated.');
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Unable to save safety settings.',
      );
    } finally {
      setSavingSafety(false);
    }
  };

  const approvedCount = logs.filter(
    (l) => l.status === 'approved' || l.status === 'auto_posted',
  ).length;
  const editedCount = logs.filter((l) => l.status === 'edited_and_approved').length;
  const dismissedCount = logs.filter((l) => l.status === 'dismissed').length;
  const suggestedOnlyCount = logs.filter(
    (l) => l.status === 'suggested' || l.status === 'queued',
  ).length;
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

  if (status === 'loading') {
    if (profileError) {
      return (
        <section className="band band-canvas">
          <div className="container" style={{ maxWidth: 760 }}>
            <div className="eyebrow">Workspace Dashboard</div>
            <h1 className="heading-md" style={{ marginBottom: 16 }}>
              Unable to Load Workspace
            </h1>
            <div className="inline-alert" role="alert" style={{ marginBottom: 24 }}>
              {profileError}
            </div>
            <button
              type="button"
              disabled={retryingSession}
              onClick={async () => {
                setRetryingSession(true);
                try {
                  await refreshProfile();
                } finally {
                  setRetryingSession(false);
                }
              }}
            >
              {retryingSession ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        </section>
      );
    }

    return (
      <section className="band band-canvas">
        <div className="container">
          <div className="eyebrow">Workspace Dashboard</div>
          <p className="body-xl" style={{ margin: 0 }}>
            Verifying session…
          </p>
        </div>
      </section>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <section className="band band-canvas">
        <div className="container">
          <div className="eyebrow">Authentication Required</div>
          <p className="body-xl" style={{ margin: 0 }}>
            Redirecting to sign in…
          </p>
        </div>
      </section>
    );
  }

  const sourceCount = profile?.knowledgeSources?.length ?? 0;
  const voiceSummary = profile?.voiceFingerprint
    ? `${
        profile.voiceFingerprint.toneMarkers?.slice(0, 3).join(', ') || 'configured'
      } (${profile.voiceFingerprint.technicalDensity || 'medium'} density)`
    : 'default';

  return (
    <>
      <section className="band-compact band-alt band-rule-bottom">
        <div className="container">
          {status === 'onboarding_required' && (
            <div
              className="inline-alert"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 16,
                flexWrap: 'wrap',
                marginTop: 0,
                marginBottom: 24,
              }}
            >
              <span>
                Finish your one-time calibration so replies cite your projects and match your voice cadence.
              </span>
              <Link href="/onboarding" className="btn-primary">
                Complete Onboarding →
              </Link>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 24,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div className="eyebrow">Profile &amp; Safeguards</div>
              <h1 className="heading-md" style={{ marginBottom: 8 }}>
                User Profile &amp; Digital Twin Sync
              </h1>
              <p style={{ margin: 0, color: 'var(--neutral-2)' }}>
                {profile?.fullName || profile?.email || user?.email || 'Member'} ·{' '}
                <strong>{sourceCount}</strong> RAG source(s) · Voice:{' '}
                <strong>{voiceSummary}</strong>
              </p>
              {profile?.networkingGoals && (
                <p className="status-note">Goals: {profile.networkingGoals}</p>
              )}
            </div>

            <div className="cta-row">
              <Link href="/profile" className="btn-outline">
                Edit Profile &amp; Calibration
              </Link>
              <button type="button" onClick={() => void connectExtension()}>
                Connect Chrome Extension
              </button>
            </div>
          </div>
          {extStatus && <p className="status-note">{extStatus}</p>}

          <div
            className="panel-box"
            style={{
              marginTop: 24,
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                cursor: 'pointer',
                marginBottom: 16,
              }}
            >
              <input
                type="checkbox"
                style={{ width: 'auto', margin: 0 }}
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
              />
              <span>
                I accept the informed consent waiver for opt-in Guarded Autopilot (score ≥ 9/10 only, 45–180s jitter).
              </span>
            </label>

            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                gap: 24,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ flex: 1, minWidth: 240, maxWidth: 420 }}>
                <label
                  htmlFor="dt-daily-cap"
                  style={{
                    fontSize: 13,
                    letterSpacing: '0.78px',
                    textTransform: 'uppercase',
                    color: 'var(--neutral-1)',
                  }}
                >
                  Daily Autopilot Cap ({dailyCap} actions / 24h)
                </label>
                <input
                  id="dt-daily-cap"
                  type="range"
                  min={10}
                  max={15}
                  value={dailyCap}
                  onChange={(e) => setDailyCap(Number(e.target.value))}
                />
              </div>
              <button
                type="button"
                disabled={savingSafety}
                onClick={() => void saveSafety()}
              >
                {savingSafety ? 'Saving…' : 'Save Safeguards'}
              </button>
            </div>
            {statusMsg && <p className="status-note">{statusMsg}</p>}
          </div>
        </div>
      </section>

      <section className="band band-canvas">
        <div className="container">
          <div className="stats-grid">
            <div className="stat-card">
              <div className="eyebrow" style={{ marginBottom: 0 }}>
                Total Records
              </div>
              <div className="stat-value">{logs.length}</div>
            </div>
            <div className="stat-card">
              <div className="eyebrow" style={{ marginBottom: 0 }}>
                Unacted
              </div>
              <div className="stat-value">{suggestedOnlyCount}</div>
            </div>
            <div className="stat-card">
              <div className="eyebrow" style={{ marginBottom: 0 }}>
                Posted (1-Click)
              </div>
              <div className="stat-value">{approvedCount}</div>
            </div>
            <div className="stat-card">
              <div className="eyebrow" style={{ marginBottom: 0 }}>
                Edited &amp; Posted
              </div>
              <div className="stat-value">{editedCount}</div>
            </div>
            <div className="stat-card">
              <div className="eyebrow" style={{ marginBottom: 0 }}>
                Skipped
              </div>
              <div className="stat-value">{dismissedCount}</div>
            </div>
            <div className="stat-card">
              <div className="eyebrow" style={{ marginBottom: 0 }}>
                1-Click Accuracy
              </div>
              <div className="stat-value">{oneClickRate}%</div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 16,
              flexWrap: 'wrap',
              marginBottom: 20,
            }}
          >
            <h2 className="heading-md">Per-Suggestion Profile History</h2>
            <div
              style={{
                display: 'flex',
                gap: 12,
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <select
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value)}
                style={{ width: 'auto', margin: 0, padding: '8px 12px' }}
              >
                <option value="all">All Platforms</option>
                <option value="x">X</option>
                <option value="linkedin">LinkedIn</option>
              </select>
              <input
                placeholder="Search author, post, or reply..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ width: 240, maxWidth: '100%', margin: 0, padding: '8px 12px' }}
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

          {actionToast && (
            <div className="inline-alert" role="status" style={{ marginTop: 0, marginBottom: 16 }}>
              {actionToast}
            </div>
          )}

          {filteredLogs.length === 0 ? (
            <div className="panel-box-alt">
              <p style={{ margin: 0, color: 'var(--neutral-1)' }}>
                No recorded suggestions match this filter yet. Browse X or LinkedIn with the overlay active to record suggestions.
              </p>
            </div>
          ) : (
            <div className="panel-box" style={{ padding: '8px 20px' }}>
              <div className="table-scroll">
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
                    const safeItemUrl = safeHttpUrl(row.item_url);
                    return (
                      <tr key={row.id}>
                        <td style={{ maxWidth: 270 }}>
                          <div style={{ fontWeight: 600 }}>
                            {row.author_name || row.platform.toUpperCase()}{' '}
                            {row.author_handle ? (
                              <span style={{ color: 'var(--neutral-1)', fontWeight: 400 }}>
                                {row.author_handle}
                              </span>
                            ) : null}
                          </div>
                          {row.post_text && (
                            <div
                              style={{
                                color: 'var(--neutral-1)',
                                fontSize: 13,
                                marginTop: 6,
                              }}
                            >
                              {row.post_text.slice(0, 140)}
                              {row.post_text.length > 140 ? '…' : ''}
                            </div>
                          )}
                          {safeItemUrl ? (
                            <a
                              href={safeItemUrl}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                fontSize: 12,
                                display: 'inline-block',
                                marginTop: 6,
                                textDecoration: 'underline',
                              }}
                            >
                              Open {row.platform.toUpperCase()} Post ↗
                            </a>
                          ) : (
                            <span
                              style={{
                                fontSize: 12,
                                display: 'inline-block',
                                marginTop: 6,
                                color: 'var(--neutral-1)',
                              }}
                            >
                              {row.platform.toUpperCase()} Post
                            </span>
                          )}
                        </td>
                        <td style={{ maxWidth: 280 }}>
                          {row.status === 'suggested' || row.status === 'queued' ? (
                            <textarea
                              rows={3}
                              value={draftEdits[row.id] ?? row.draft_text ?? ''}
                              onChange={(e) =>
                                setDraftEdits((prev) => ({
                                  ...prev,
                                  [row.id]: e.target.value,
                                }))
                              }
                              style={{
                                margin: 0,
                                fontSize: 13,
                                padding: '8px 10px',
                                lineHeight: 1.4,
                              }}
                              aria-label={`Edit comment for ${row.author_handle || row.author_name || 'post'}`}
                            />
                          ) : (
                            row.draft_text || <span style={{ color: 'var(--neutral-1)' }}>—</span>
                          )}
                        </td>
                        <td style={{ maxWidth: 240 }}>
                          {row.final_text ? (
                            <span>{row.final_text}</span>
                          ) : row.status === 'suggested' || row.status === 'queued' ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  disabled={
                                    postingId === row.id ||
                                    !(draftEdits[row.id] ?? row.draft_text ?? '').trim()
                                  }
                                  style={{ height: 34, padding: '0 16px', fontSize: 13 }}
                                  onClick={() => void handlePostFromDashboard(row)}
                                >
                                  {postingId === row.id ? 'Posting…' : 'Post ↵'}
                                </button>
                                <button
                                  type="button"
                                  className="btn-sm-outline"
                                  disabled={postingId === row.id}
                                  onClick={() => void handleSkipFromDashboard(row)}
                                >
                                  Skip
                                </button>
                              </div>
                              <span style={{ color: 'var(--neutral-1)', fontSize: 11 }}>
                                {row.platform === 'x'
                                  ? 'Posts directly via extension & logs'
                                  : 'Copies reply & opens LinkedIn post'}
                              </span>
                            </div>
                          ) : (
                            <span style={{ color: 'var(--neutral-1)' }}>Not posted</span>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div style={{ marginBottom: 6 }}>
                            <span className="badge">{row.relevance_score}/10</span>{' '}
                            {row.search_used && <span className="badge">Search</span>}{' '}
                            {row.vision_used && <span className="badge">Vision</span>}
                          </div>
                          <span className={badgeClass(row.status)}>
                            {STATUS_LABELS[row.status] ?? row.status}
                          </span>
                        </td>
                        <td
                          style={{
                            fontSize: 13,
                            color: 'var(--neutral-1)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {new Date(when).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
