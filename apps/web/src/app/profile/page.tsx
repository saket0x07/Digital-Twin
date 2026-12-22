'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ProfileUpdatePayload, VoiceFingerprint } from '@digital-twin/shared';
import { useAuth } from '@/lib/auth-context';
import { getSupabaseClient } from '@/lib/supabase';

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseLineList(raw: string): string[] {
  return raw
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseVoiceSamples(raw: string): string[] {
  return raw
    .split(/\n---\n|\n{2,}/)
    .map((item) => item.trim())
    .filter(Boolean);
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

function extractApiError(raw: string, statusCode: number, fallback: string): string {
  if (!raw) return `${fallback} (${statusCode})`;
  try {
    const parsed = JSON.parse(raw) as {
      detail?: string | Array<{ msg?: string }>;
    };
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return parsed.detail;
    }
    if (Array.isArray(parsed.detail) && parsed.detail[0]?.msg) {
      return parsed.detail[0].msg;
    }
  } catch {
    // Fall back to text slice
  }
  return raw.slice(0, 200);
}

export default function ProfilePage() {
  const router = useRouter();
  const {
    status,
    user,
    accessToken,
    profile,
    profileError,
    refreshProfile,
    signOut,
  } = useAuth();

  const initializedUserRef = useRef<string | null>(null);

  // Band 1: Personal Identity & Goals
  const [fullName, setFullName] = useState('');
  const [headline, setHeadline] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [networkingGoals, setNetworkingGoals] = useState('');
  const [targetPersonasRaw, setTargetPersonasRaw] = useState('');
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalMsg, setPersonalMsg] = useState('');
  const [personalError, setPersonalError] = useState('');

  // Band 2: Voice Fingerprint Calibration
  const [voicePlatform, setVoicePlatform] = useState<'global' | 'x' | 'linkedin'>('global');
  const [toneMarkersRaw, setToneMarkersRaw] = useState('');
  const [casingStyle, setCasingStyle] = useState('standard');
  const [punctuationHabitsRaw, setPunctuationHabitsRaw] = useState('');
  const [technicalDensity, setTechnicalDensity] = useState<'low' | 'medium' | 'high'>('medium');
  const [bannedPhrasesRaw, setBannedPhrasesRaw] = useState(
    'delve, game-changer, tapestry, testament',
  );
  const [fewShotAnchorsRaw, setFewShotAnchorsRaw] = useState('');
  const [savingVoice, setSavingVoice] = useState(false);
  const [voiceSaveMsg, setVoiceSaveMsg] = useState('');
  const [voiceSaveError, setVoiceSaveError] = useState('');

  const [showReExtract, setShowReExtract] = useState(false);
  const [reExtractSamplesRaw, setReExtractSamplesRaw] = useState('');
  const [reExtracting, setReExtracting] = useState(false);
  const [reExtractMsg, setReExtractMsg] = useState('');
  const [reExtractError, setReExtractError] = useState('');

  // Band 3: Knowledge Base Archive
  const kbFileInputRef = useRef<HTMLInputElement | null>(null);
  const [kbFile, setKbFile] = useState<File | null>(null);
  const [kbGithubUrl, setKbGithubUrl] = useState('');
  const [kbPortfolioUrl, setKbPortfolioUrl] = useState('');
  const [ingestingKb, setIngestingKb] = useState(false);
  const [kbMsg, setKbMsg] = useState('');
  const [kbError, setKbError] = useState('');

  // Band 4: Guarded Autopilot Safeguards & Extension Sync
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [dailyCap, setDailyCap] = useState(12);
  const [savingSafety, setSavingSafety] = useState(false);
  const [safetyMsg, setSafetyMsg] = useState('');
  const [safetyError, setSafetyError] = useState('');
  const [extStatus, setExtStatus] = useState('');
  const [syncToken, setSyncToken] = useState('');
  const [copiedToken, setCopiedToken] = useState(false);

  const [retryingSession, setRetryingSession] = useState(false);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login?next=/profile');
    }
  }, [status, router]);

  useEffect(() => {
    if (!profile) return;
    if (initializedUserRef.current === profile.id) return;
    initializedUserRef.current = profile.id;

    setFullName(profile.fullName || '');
    setHeadline(profile.headline || '');
    setCompany(profile.company || '');
    setLocation(profile.location || '');
    setBio(profile.bio || '');
    setGithubUrl(profile.githubUrl || '');
    setPortfolioUrl(profile.portfolioUrl || '');
    setNetworkingGoals(profile.networkingGoals || '');
    setTargetPersonasRaw((profile.targetPersonas ?? []).join(', '));

    if (profile.voiceFingerprint) {
      setVoicePlatform(profile.voiceFingerprint.platform || 'global');
      setToneMarkersRaw((profile.voiceFingerprint.toneMarkers ?? []).join(', '));
      setCasingStyle(profile.voiceFingerprint.casingStyle || 'standard');
      setPunctuationHabitsRaw((profile.voiceFingerprint.punctuationHabits ?? []).join(', '));
      setTechnicalDensity(profile.voiceFingerprint.technicalDensity || 'medium');
      setBannedPhrasesRaw((profile.voiceFingerprint.bannedPhrases ?? []).join(', '));
      setFewShotAnchorsRaw((profile.voiceFingerprint.fewShotAnchors ?? []).join('\n'));
    }

    setConsentAccepted(Boolean(profile.autopilotConsentAccepted));
    const initialCap = profile.autopilotDailyCap ?? 12;
    setDailyCap(Math.min(15, Math.max(10, initialCap)));
  }, [profile]);

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) {
      setSyncToken(accessToken ?? '');
      return;
    }
    sb.auth.getSession().then(({ data }) => {
      if (data.session?.access_token) {
        const refresh = data.session.refresh_token;
        setSyncToken(
          refresh ? `${data.session.access_token}::${refresh}` : data.session.access_token,
        );
      } else {
        setSyncToken(accessToken ?? '');
      }
    });
  }, [accessToken, status]);

  const personaTags = useMemo(() => parseCommaList(targetPersonasRaw), [targetPersonasRaw]);

  const patchProfile = async (payload: ProfileUpdatePayload) => {
    if (!accessToken) {
      throw new Error('Authentication session missing. Please sign in again.');
    }
    const res = await fetch('/api/backend/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    });
    const raw = await res.text();
    if (!res.ok) {
      throw new Error(extractApiError(raw, res.status, 'Failed to update profile'));
    }
    await refreshProfile();
  };

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    setPersonalMsg('');
    setPersonalError('');

    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setPersonalError('Full Name cannot be empty.');
      return;
    }

    setSavingPersonal(true);
    try {
      await patchProfile({
        fullName: trimmedName,
        headline: headline.trim(),
        company: company.trim(),
        location: location.trim(),
        bio: bio.trim(),
        githubUrl: githubUrl.trim(),
        portfolioUrl: portfolioUrl.trim(),
        networkingGoals: networkingGoals.trim(),
        targetPersonas: personaTags,
      });
      setPersonalMsg('Personal identity and networking goals saved.');
    } catch (err) {
      setPersonalError(
        err instanceof Error ? err.message : 'Unable to save personal details.',
      );
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleSaveVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setVoiceSaveMsg('');
    setVoiceSaveError('');
    setSavingVoice(true);

    try {
      await patchProfile({
        voiceCalibration: {
          platform: voicePlatform,
          toneMarkers: parseCommaList(toneMarkersRaw),
          casingStyle: casingStyle.trim() || 'standard',
          punctuationHabits: parseCommaList(punctuationHabitsRaw),
          technicalDensity,
          bannedPhrases: parseCommaList(bannedPhrasesRaw),
          fewShotAnchors: parseLineList(fewShotAnchorsRaw),
        },
      });
      setVoiceSaveMsg('Voice fingerprint calibration updated.');
    } catch (err) {
      setVoiceSaveError(
        err instanceof Error ? err.message : 'Unable to save voice calibration.',
      );
    } finally {
      setSavingVoice(false);
    }
  };

  const handleReExtractVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setReExtractMsg('');
    setReExtractError('');

    const samples = parseVoiceSamples(reExtractSamplesRaw);
    if (samples.length < 3) {
      setReExtractError(
        'Paste at least 3 writing samples separated by blank lines or --- to re-extract.',
      );
      return;
    }

    if (!accessToken) {
      setReExtractError('Authentication session missing. Please sign in again.');
      return;
    }

    setReExtracting(true);
    try {
      const res = await fetch('/api/backend/ingest/voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          platform: voicePlatform,
          samples,
        }),
      });
      const raw = await res.text();
      if (!res.ok) {
        setReExtractError(extractApiError(raw, res.status, 'Voice re-extraction failed'));
        return;
      }

      const fp = JSON.parse(raw) as VoiceFingerprint;
      setToneMarkersRaw((fp.toneMarkers ?? []).join(', '));
      setCasingStyle(fp.casingStyle || 'standard');
      setPunctuationHabitsRaw((fp.punctuationHabits ?? []).join(', '));
      setTechnicalDensity(fp.technicalDensity || 'medium');
      setBannedPhrasesRaw((fp.bannedPhrases ?? []).join(', '));
      setFewShotAnchorsRaw((fp.fewShotAnchors ?? []).join('\n'));
      await refreshProfile();
      setReExtractMsg('Voice fingerprint re-extracted and applied.');
      setReExtractSamplesRaw('');
    } catch (err) {
      setReExtractError(
        err instanceof Error ? err.message : 'Unable to re-extract voice fingerprint.',
      );
    } finally {
      setReExtracting(false);
    }
  };

  const handleIngestKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    setKbMsg('');
    setKbError('');

    const cleanGithub = kbGithubUrl.trim();
    const cleanPortfolio = kbPortfolioUrl.trim();
    if (!kbFile && !cleanGithub && !cleanPortfolio) {
      setKbError('Select a resume file or provide a GitHub / Portfolio URL.');
      return;
    }

    if (!accessToken) {
      setKbError('Authentication session missing. Please sign in again.');
      return;
    }

    const form = new FormData();
    if (kbFile) form.append('file', kbFile);
    if (cleanGithub) form.append('github_url', cleanGithub);
    if (cleanPortfolio) form.append('portfolio_url', cleanPortfolio);

    setIngestingKb(true);
    try {
      const res = await fetch('/api/backend/ingest/knowledge', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: form,
      });
      const raw = await res.text();
      if (!res.ok) {
        setKbError(extractApiError(raw, res.status, 'Knowledge ingestion failed'));
        return;
      }
      const body = raw
        ? (JSON.parse(raw) as { sourcesIngested?: number; chunksStored?: number })
        : {};
      await refreshProfile();
      if (cleanGithub) setGithubUrl(cleanGithub);
      if (cleanPortfolio) setPortfolioUrl(cleanPortfolio);
      setKbFile(null);
      if (kbFileInputRef.current) {
        kbFileInputRef.current.value = '';
      }
      setKbGithubUrl('');
      setKbPortfolioUrl('');
      setKbMsg(
        `Added ${body.sourcesIngested ?? 0} source(s) and ${body.chunksStored ?? 0} RAG chunk(s).`,
      );
    } catch (err) {
      setKbError(
        err instanceof Error ? err.message : 'Unable to ingest knowledge source.',
      );
    } finally {
      setIngestingKb(false);
    }
  };

  const handleSaveSafeguards = async (e: React.FormEvent) => {
    e.preventDefault();
    setSafetyMsg('');
    setSafetyError('');
    setSavingSafety(true);

    try {
      await patchProfile({
        autopilotConsentAccepted: consentAccepted,
        autopilotDailyCap: dailyCap,
      });
      setSafetyMsg('Guarded autopilot safeguards updated.');
    } catch (err) {
      setSafetyError(
        err instanceof Error ? err.message : 'Unable to save autopilot safeguards.',
      );
    } finally {
      setSavingSafety(false);
    }
  };

  const handleConnectExtension = async () => {
    const sb = getSupabaseClient();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    const token = data.session?.access_token || accessToken;
    const refresh = data.session?.refresh_token || '';
    if (!token) {
      setExtStatus('Sign in first to sync the Chrome Extension.');
      return;
    }
    const packed = refresh ? `${token}::${refresh}` : token;
    setSyncToken(packed);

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
          if (res?.ok) {
            setExtStatus('Extension synced. Switch to X or LinkedIn to view overlays.');
          } else {
            void navigator.clipboard.writeText(packed);
            setExtStatus('Extension did not respond — copied sync token to clipboard.');
          }
        },
      );
      return;
    }

    await navigator.clipboard.writeText(packed);
    setExtStatus('Copied sync token to clipboard — paste into the Extension drawer.');
  };

  if (status === 'loading') {
    if (profileError) {
      return (
        <section className="band band-canvas">
          <div className="container" style={{ maxWidth: 760 }}>
            <div className="eyebrow">Profile Management</div>
            <h1 className="heading-md" style={{ marginBottom: 16 }}>
              Unable to Load Profile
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
          <div className="eyebrow">Profile Management</div>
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

  const sources = profile?.knowledgeSources ?? [];

  return (
    <>
      <section className="band-compact band-canvas band-rule-bottom">
        <div className="container">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: 24,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div className="eyebrow">
                Member Profile · {profile?.email || user?.email || 'Authenticated'}
              </div>
              <h1 className="display-md" style={{ marginBottom: 12 }}>
                {profile?.fullName || 'Your Digital Twin Profile'}
              </h1>
              <p className="body-xl" style={{ maxWidth: 740, margin: 0 }}>
                Refine your personal identity, voice fingerprint calibration, indexed knowledge archive, and guarded autopilot safeguards.
              </p>
            </div>
            <div className="cta-row">
              <Link href="/dashboard" className="btn-outline">
                Open Dashboard
              </Link>
            </div>
          </div>

          {status === 'onboarding_required' && (
            <div
              className="inline-alert"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <span>
                Your one-time onboarding calibration is still open. Finish the guided setup whenever you are ready.
              </span>
              <Link href="/onboarding" className="btn-primary">
                Complete Onboarding →
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Band 1 (#FFFFFF): Personal Identity & Goals */}
      <section className="band band-canvas band-rule-bottom">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Band 01 · Identity</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Personal Identity &amp; Goals
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 16 }}>
                Keep your role, company, links, and networking priorities current. Every update persists directly with your backend profile and refreshes relevance scoring.
              </p>
              {profile?.onboardingCompletedAt && (
                <p className="status-note">
                  Onboarded on {new Date(profile.onboardingCompletedAt).toLocaleDateString()}
                </p>
              )}
            </div>

            <div className="panel-box">
              <form onSubmit={handleSavePersonal}>
                <div className="two-grid">
                  <div>
                    <label htmlFor="dt-prof-fullname">Full Name *</label>
                    <input
                      id="dt-prof-fullname"
                      type="text"
                      maxLength={120}
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="dt-prof-headline">Headline / Role</label>
                    <input
                      id="dt-prof-headline"
                      type="text"
                      maxLength={160}
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="dt-prof-company">Company</label>
                    <input
                      id="dt-prof-company"
                      type="text"
                      maxLength={120}
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="dt-prof-location">Location</label>
                    <input
                      id="dt-prof-location"
                      type="text"
                      maxLength={120}
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                    />
                  </div>
                </div>

                <label htmlFor="dt-prof-bio">Bio</label>
                <textarea
                  id="dt-prof-bio"
                  rows={3}
                  maxLength={1000}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                />

                <div className="two-grid">
                  <div>
                    <label htmlFor="dt-prof-github">GitHub URL</label>
                    <input
                      id="dt-prof-github"
                      type="url"
                      maxLength={300}
                      placeholder="https://github.com/username"
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="dt-prof-portfolio">Portfolio URL</label>
                    <input
                      id="dt-prof-portfolio"
                      type="url"
                      maxLength={300}
                      placeholder="https://yoursite.dev"
                      value={portfolioUrl}
                      onChange={(e) => setPortfolioUrl(e.target.value)}
                    />
                  </div>
                </div>

                <label htmlFor="dt-prof-goals">Networking Goals</label>
                <textarea
                  id="dt-prof-goals"
                  rows={3}
                  maxLength={1000}
                  value={networkingGoals}
                  onChange={(e) => setNetworkingGoals(e.target.value)}
                />

                <label htmlFor="dt-prof-personas">Target Personas (comma-separated)</label>
                <input
                  id="dt-prof-personas"
                  type="text"
                  placeholder="AI infra engineers, seed founders, maintainers"
                  value={targetPersonasRaw}
                  onChange={(e) => setTargetPersonasRaw(e.target.value)}
                />

                {personaTags.length > 0 && (
                  <div className="tag-list" aria-label="Target personas preview">
                    {personaTags.map((tag) => (
                      <span key={tag} className="tag-chip">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                <button type="submit" disabled={savingPersonal}>
                  {savingPersonal ? 'Saving…' : 'Save Personal Details'}
                </button>
              </form>

              {personalMsg && (
                <div className="inline-alert" role="status">
                  {personalMsg}
                </div>
              )}
              {personalError && (
                <div className="inline-alert" role="alert">
                  {personalError}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Band 2 (#DBDED5): Voice Fingerprint Calibration */}
      <section className="band band-alt band-rule-bottom">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Band 02 · Voice Calibration</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Voice Fingerprint Calibration
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 20 }}>
                Adjust tone markers, casing, punctuation habits, technical density, banned phrases, and few-shot anchor examples—or re-extract directly from fresh organic posts.
              </p>

              <button
                type="button"
                className="secondary"
                onClick={() => setShowReExtract((prev) => !prev)}
              >
                {showReExtract
                  ? 'Hide Sample Re-Extractor'
                  : 'Re-Extract from Writing Samples'}
              </button>

              {profile?.voiceFingerprint?.updatedAt && (
                <p className="status-note">
                  Last calibrated {new Date(profile.voiceFingerprint.updatedAt).toLocaleString()}
                </p>
              )}

              {showReExtract && (
                <div className="panel-box" style={{ marginTop: 20 }}>
                  <form onSubmit={handleReExtractVoice}>
                    <div className="eyebrow" style={{ marginBottom: 8 }}>
                      Re-Extract from Samples
                    </div>
                    <label htmlFor="dt-prof-reextract">
                      Paste 3+ posts (separated by blank lines or ---)
                    </label>
                    <textarea
                      id="dt-prof-reextract"
                      rows={5}
                      value={reExtractSamplesRaw}
                      onChange={(e) => setReExtractSamplesRaw(e.target.value)}
                      placeholder="Paste at least 3 recent posts or replies..."
                    />
                    <button type="submit" disabled={reExtracting}>
                      {reExtracting ? 'Re-Extracting…' : 'Run Voice Extraction'}
                    </button>
                  </form>
                  {reExtractMsg && (
                    <div className="inline-alert" role="status">
                      {reExtractMsg}
                    </div>
                  )}
                  {reExtractError && (
                    <div className="inline-alert" role="alert">
                      {reExtractError}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="panel-box">
              <form onSubmit={handleSaveVoice}>
                <div className="two-grid">
                  <div>
                    <label htmlFor="dt-prof-voice-platform">Platform</label>
                    <select
                      id="dt-prof-voice-platform"
                      value={voicePlatform}
                      onChange={(e) =>
                        setVoicePlatform(e.target.value as 'global' | 'x' | 'linkedin')
                      }
                    >
                      <option value="global">Global</option>
                      <option value="x">X (Twitter)</option>
                      <option value="linkedin">LinkedIn</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="dt-prof-voice-density">Technical Density</label>
                    <select
                      id="dt-prof-voice-density"
                      value={technicalDensity}
                      onChange={(e) =>
                        setTechnicalDensity(e.target.value as 'low' | 'medium' | 'high')
                      }
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>

                <div className="two-grid">
                  <div>
                    <label htmlFor="dt-prof-voice-casing">Casing Style</label>
                    <input
                      id="dt-prof-voice-casing"
                      type="text"
                      maxLength={60}
                      value={casingStyle}
                      onChange={(e) => setCasingStyle(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="dt-prof-voice-markers">
                      Tone Markers (comma-separated)
                    </label>
                    <input
                      id="dt-prof-voice-markers"
                      type="text"
                      placeholder="direct, analytical, understated"
                      value={toneMarkersRaw}
                      onChange={(e) => setToneMarkersRaw(e.target.value)}
                    />
                  </div>
                </div>

                <label htmlFor="dt-prof-voice-punct">
                  Punctuation Habits (comma-separated)
                </label>
                <input
                  id="dt-prof-voice-punct"
                  type="text"
                  placeholder="em-dash, short clauses, minimal exclamation"
                  value={punctuationHabitsRaw}
                  onChange={(e) => setPunctuationHabitsRaw(e.target.value)}
                />

                <label htmlFor="dt-prof-voice-banned">
                  Banned Phrases (comma-separated)
                </label>
                <input
                  id="dt-prof-voice-banned"
                  type="text"
                  value={bannedPhrasesRaw}
                  onChange={(e) => setBannedPhrasesRaw(e.target.value)}
                />

                <label htmlFor="dt-prof-voice-anchors">
                  Few-Shot Anchors (one example per line)
                </label>
                <textarea
                  id="dt-prof-voice-anchors"
                  rows={4}
                  placeholder="Paste representative 1-line replies you stand behind..."
                  value={fewShotAnchorsRaw}
                  onChange={(e) => setFewShotAnchorsRaw(e.target.value)}
                />

                <button type="submit" disabled={savingVoice}>
                  {savingVoice ? 'Saving Calibration…' : 'Save Voice Calibration'}
                </button>
              </form>

              {voiceSaveMsg && (
                <div className="inline-alert" role="status">
                  {voiceSaveMsg}
                </div>
              )}
              {voiceSaveError && (
                <div className="inline-alert" role="alert">
                  {voiceSaveError}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Band 3 (#FFFFFF): Knowledge Base Archive */}
      <section className="band band-canvas band-rule-bottom">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Band 03 · Knowledge Archive</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Knowledge Base Archive
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 20 }}>
                Review indexed documents and URLs powering your retrieval context, or ingest additional material anytime.
              </p>

              <div className="stat-card" style={{ marginBottom: 24 }}>
                <div className="eyebrow" style={{ marginBottom: 0 }}>
                  Total Embedded RAG Chunks
                </div>
                <div className="stat-value">{profile?.knowledgeChunkCount ?? 0}</div>
              </div>

              <div className="panel-box">
                <form onSubmit={handleIngestKnowledge}>
                  <div className="eyebrow" style={{ marginBottom: 12 }}>
                    Ingest Additional Source
                  </div>
                  <label htmlFor="dt-prof-kb-file">
                    Resume / Document (.pdf, .docx, .md, .txt)
                  </label>
                  <input
                    ref={kbFileInputRef}
                    id="dt-prof-kb-file"
                    type="file"
                    accept=".pdf,.docx,.md,.txt"
                    onChange={(e) => setKbFile(e.target.files?.[0] ?? null)}
                  />
                  <label htmlFor="dt-prof-kb-github">Additional GitHub URL</label>
                  <input
                    id="dt-prof-kb-github"
                    type="url"
                    maxLength={300}
                    placeholder="https://github.com/username"
                    value={kbGithubUrl}
                    onChange={(e) => setKbGithubUrl(e.target.value)}
                  />
                  <label htmlFor="dt-prof-kb-portfolio">Additional Portfolio / Essay URL</label>
                  <input
                    id="dt-prof-kb-portfolio"
                    type="url"
                    maxLength={300}
                    placeholder="https://yoursite.dev/notes"
                    value={kbPortfolioUrl}
                    onChange={(e) => setKbPortfolioUrl(e.target.value)}
                  />
                  <button type="submit" disabled={ingestingKb}>
                    {ingestingKb ? 'Indexing Source…' : 'Ingest Knowledge Source'}
                  </button>
                </form>

                {kbMsg && (
                  <div className="inline-alert" role="status">
                    {kbMsg}
                  </div>
                )}
                {kbError && (
                  <div className="inline-alert" role="alert">
                    {kbError}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="eyebrow" style={{ marginBottom: 12 }}>
                Indexed Sources ({sources.length})
              </div>
              {sources.length === 0 ? (
                <div className="panel-box-alt">
                  <p style={{ margin: 0, color: 'var(--neutral-1)' }}>
                    No knowledge sources have been indexed yet. Upload a resume or add a GitHub / portfolio URL on the left.
                  </p>
                </div>
              ) : (
                <div className="panel-box" style={{ padding: 0 }}>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Source</th>
                          <th>Status</th>
                          <th>Indexed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sources.map((src) => {
                          const safeSourceUrl = safeHttpUrl(src.sourceUrl);
                          return (
                            <tr key={src.id}>
                              <td>
                                <span className="badge">{src.sourceType}</span>
                              </td>
                              <td style={{ wordBreak: 'break-word' }}>
                                {safeSourceUrl ? (
                                  <a
                                    href={safeSourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ textDecoration: 'underline' }}
                                  >
                                    {safeSourceUrl}
                                  </a>
                                ) : src.sourceUrl ? (
                                  <span>{src.sourceUrl}</span>
                                ) : (
                                  <span>Uploaded Document</span>
                                )}
                              </td>
                              <td>
                                <span
                                  className={
                                    src.status === 'ready'
                                      ? 'badge badge-ok'
                                      : src.status === 'failed'
                                        ? 'badge badge-warn'
                                        : 'badge badge-muted'
                                  }
                                >
                                  {src.status}
                                </span>
                              </td>
                              <td style={{ whiteSpace: 'nowrap', color: 'var(--neutral-1)', fontSize: 13 }}>
                                {src.createdAt
                                  ? new Date(src.createdAt).toLocaleDateString()
                                  : '—'}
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
          </div>
        </div>
      </section>

      {/* Band 4 (#DBDED5): Guarded Autopilot Safeguards & Extension Sync */}
      <section className="band band-alt">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Band 04 · Safeguards &amp; Sync</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Guarded Autopilot &amp; Extension Sync
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 24 }}>
                Control opt-in autopilot limits and connect your Chrome extension overlay with your active session credentials.
              </p>

              <div className="cta-row">
                <button type="button" onClick={() => void handleConnectExtension()}>
                  Connect Chrome Extension
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    await signOut();
                    router.replace('/');
                  }}
                >
                  Sign Out
                </button>
              </div>
              {extStatus && (
                <div className="inline-alert" role="status">
                  {extStatus}
                </div>
              )}
            </div>

            <div className="panel-box">
              <form onSubmit={handleSaveSafeguards}>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    cursor: 'pointer',
                    marginBottom: 20,
                  }}
                >
                  <input
                    type="checkbox"
                    style={{ width: 'auto', margin: '3px 0 0' }}
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                  />
                  <span>
                    I accept the informed consent waiver for opt-in Guarded Autopilot (score ≥ 9/10 only, 45–180s jitter).
                  </span>
                </label>

                <label htmlFor="dt-prof-daily-cap">
                  Daily Autopilot Cap ({dailyCap} actions / 24h)
                </label>
                <input
                  id="dt-prof-daily-cap"
                  type="range"
                  min={10}
                  max={15}
                  value={dailyCap}
                  onChange={(e) => setDailyCap(Number(e.target.value))}
                />

                <button type="submit" disabled={savingSafety}>
                  {savingSafety ? 'Saving…' : 'Save Safeguards'}
                </button>
              </form>

              {safetyMsg && (
                <div className="inline-alert" role="status">
                  {safetyMsg}
                </div>
              )}
              {safetyError && (
                <div className="inline-alert" role="alert">
                  {safetyError}
                </div>
              )}

              {syncToken && (
                <div
                  style={{
                    borderTop: '1px solid var(--border)',
                    marginTop: 28,
                    paddingTop: 20,
                  }}
                >
                  <label htmlFor="dt-prof-sync-token">Extension Sync Token</label>
                  <textarea
                    id="dt-prof-sync-token"
                    readOnly
                    rows={3}
                    value={syncToken}
                  />
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(syncToken);
                      setCopiedToken(true);
                      setTimeout(() => setCopiedToken(false), 1500);
                    }}
                  >
                    {copiedToken ? 'Copied Sync Token' : 'Copy Sync Token'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
