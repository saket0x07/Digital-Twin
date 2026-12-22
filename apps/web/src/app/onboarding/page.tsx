'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type {
  OnboardingCompletePayload,
  VoiceFingerprint,
} from '@digital-twin/shared';
import { useAuth } from '@/lib/auth-context';

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseVoiceSamples(raw: string): string[] {
  return raw
    .split(/\n---\n|\n{2,}/)
    .map((sample) => sample.trim())
    .filter(Boolean);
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
    // Fall back to text snippet
  }
  return raw.slice(0, 200);
}

export default function OnboardingPage() {
  const router = useRouter();
  const {
    status,
    user,
    accessToken,
    profile,
    profileError,
    refreshProfile,
  } = useAuth();

  // Pre-fill once per user so background token refreshes never clobber edits
  const initializedUserRef = useRef<string | null>(null);

  // Section 1: Personal Details
  const [fullName, setFullName] = useState('');
  const [headline, setHeadline] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');

  // Section 2: Track A — Knowledge Base
  const [file, setFile] = useState<File | null>(null);
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [networkingGoals, setNetworkingGoals] = useState('');
  const [targetPersonasRaw, setTargetPersonasRaw] = useState('');
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);
  const [knowledgeMsg, setKnowledgeMsg] = useState('');
  const [knowledgeError, setKnowledgeError] = useState('');
  const [indexedFileSignature, setIndexedFileSignature] = useState<string>('');
  const [indexedGithubUrl, setIndexedGithubUrl] = useState<string>('');
  const [indexedPortfolioUrl, setIndexedPortfolioUrl] = useState<string>('');

  // Section 3: Track B — Voice Fingerprint + Manual Fallback
  const [platform, setPlatform] = useState<'global' | 'x' | 'linkedin'>('global');
  const [samplesRaw, setSamplesRaw] = useState('');
  const [voiceResult, setVoiceResult] = useState<VoiceFingerprint | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceMsg, setVoiceMsg] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [extractedVoiceSignature, setExtractedVoiceSignature] = useState<string>('');

  const [technicalDensity, setTechnicalDensity] = useState<'low' | 'medium' | 'high'>('medium');
  const [casingStyle, setCasingStyle] = useState('standard');
  const [bannedPhrasesRaw, setBannedPhrasesRaw] = useState(
    'delve, game-changer, tapestry, testament',
  );
  const [manualVoiceTouched, setManualVoiceTouched] = useState(false);

  // Section 4: Finalize
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState('');
  const [retryingSession, setRetryingSession] = useState(false);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login?next=/onboarding');
    } else if (status === 'onboarded') {
      router.replace('/profile');
    }
  }, [status, router]);

  useEffect(() => {
    if (status !== 'onboarding_required' || !profile) return;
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
      setPlatform(profile.voiceFingerprint.platform || 'global');
      setTechnicalDensity(profile.voiceFingerprint.technicalDensity || 'medium');
      setCasingStyle(profile.voiceFingerprint.casingStyle || 'standard');
      setBannedPhrasesRaw((profile.voiceFingerprint.bannedPhrases ?? []).join(', '));
      setVoiceResult(profile.voiceFingerprint);
    }

    const existingSources = profile.knowledgeSources ?? [];
    if (profile.githubUrl && existingSources.some((s) => s.sourceUrl === profile.githubUrl)) {
      setIndexedGithubUrl(profile.githubUrl.trim());
    }
    if (
      profile.portfolioUrl &&
      existingSources.some((s) => s.sourceUrl === profile.portfolioUrl)
    ) {
      setIndexedPortfolioUrl(profile.portfolioUrl.trim());
    }
  }, [status, profile]);

  const personaTags = useMemo(() => parseCommaList(targetPersonasRaw), [targetPersonasRaw]);

  const currentFileSignature = file ? `${file.name}:${file.size}:${file.lastModified}` : '';

  const runKnowledgeIngest = async (opts: {
    selectedFile: File | null;
    github: string;
    portfolio: string;
    goals: string;
  }): Promise<boolean> => {
    if (!accessToken) {
      setKnowledgeError('Authentication session expired. Please sign in again.');
      return false;
    }

    const form = new FormData();
    if (opts.selectedFile) form.append('file', opts.selectedFile);
    if (opts.github) form.append('github_url', opts.github);
    if (opts.portfolio) form.append('portfolio_url', opts.portfolio);
    if (opts.goals) form.append('networking_goals', opts.goals);

    setKnowledgeBusy(true);
    setKnowledgeError('');
    setKnowledgeMsg('Indexing knowledge sources…');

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
        const errText = extractApiError(raw, res.status, 'Knowledge indexing failed');
        setKnowledgeMsg('');
        setKnowledgeError(errText);
        return false;
      }
      const body = raw
        ? (JSON.parse(raw) as { sourcesIngested?: number; chunksStored?: number })
        : {};
      if (opts.selectedFile) {
        setIndexedFileSignature(`${opts.selectedFile.name}:${opts.selectedFile.size}:${opts.selectedFile.lastModified}`);
      }
      if (opts.github) {
        setIndexedGithubUrl(opts.github);
      }
      if (opts.portfolio) {
        setIndexedPortfolioUrl(opts.portfolio);
      }
      setKnowledgeMsg(
        `Indexed ${body.sourcesIngested ?? 0} source(s) into ${body.chunksStored ?? 0} RAG chunks.`,
      );
      return true;
    } catch (err) {
      setKnowledgeMsg('');
      setKnowledgeError(
        `Backend unreachable (${err instanceof Error ? err.message : 'network error'}). Make sure FastAPI is running on port 8000.`,
      );
      return false;
    } finally {
      setKnowledgeBusy(false);
    }
  };

  const handleBuildKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanGithub = githubUrl.trim();
    const cleanPortfolio = portfolioUrl.trim();
    const cleanGoals = networkingGoals.trim();

    if (!file && !cleanGithub && !cleanPortfolio && !cleanGoals) {
      setKnowledgeMsg('');
      setKnowledgeError('Provide a resume, GitHub URL, portfolio URL, or networking goals.');
      return;
    }

    const ok = await runKnowledgeIngest({
      selectedFile: file,
      github: cleanGithub,
      portfolio: cleanPortfolio,
      goals: cleanGoals,
    });
    if (ok) {
      await refreshProfile();
    }
  };

  const runVoiceIngest = async (
    targetPlatform: 'global' | 'x' | 'linkedin',
    samples: string[],
    rawSignature: string,
  ): Promise<boolean> => {
    if (!accessToken) {
      setVoiceError('Authentication session expired. Please sign in again.');
      return false;
    }

    setVoiceBusy(true);
    setVoiceError('');
    setVoiceMsg('Extracting Voice Fingerprint…');

    try {
      const res = await fetch('/api/backend/ingest/voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ platform: targetPlatform, samples }),
      });
      const raw = await res.text();
      if (!res.ok) {
        const errText = extractApiError(raw, res.status, 'Voice extraction failed');
        setVoiceMsg('');
        setVoiceError(errText);
        return false;
      }

      const fp = JSON.parse(raw) as VoiceFingerprint;
      setVoiceResult(fp);
      setExtractedVoiceSignature(rawSignature);
      setTechnicalDensity(fp.technicalDensity || 'medium');
      setCasingStyle(fp.casingStyle || 'standard');
      setBannedPhrasesRaw((fp.bannedPhrases ?? []).join(', '));
      setManualVoiceTouched(false);
      setVoiceMsg('Voice Fingerprint extracted and saved.');
      return true;
    } catch (err) {
      setVoiceMsg('');
      setVoiceError(
        `Backend unreachable (${err instanceof Error ? err.message : 'network error'}). Make sure FastAPI is running on port 8000.`,
      );
      return false;
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleExtractVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const samples = parseVoiceSamples(samplesRaw);
    if (samples.length < 3) {
      setVoiceMsg('');
      setVoiceError('Paste at least 3 writing samples separated by blank lines or ---');
      return;
    }
    const sig = `${platform}::${samples.join('\n---\n')}`;
    const ok = await runVoiceIngest(platform, samples, sig);
    if (ok) {
      await refreshProfile();
    }
  };

  const handleCompleteOnboarding = async () => {
    setCompleteError('');

    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setCompleteError('Full Name is required before completing onboarding.');
      return;
    }

    if (!accessToken) {
      setCompleteError('Authentication session missing. Please sign in again.');
      return;
    }

    // Check Track B unsubmitted samples validation before running network calls
    const samples = parseVoiceSamples(samplesRaw);
    const voiceSig = `${platform}::${samples.join('\n---\n')}`;
    const hasUnsubmittedSamples = samples.length > 0 && voiceSig !== extractedVoiceSignature;

    if (hasUnsubmittedSamples && samples.length < 3) {
      setCompleteError(
        'Paste at least 3 writing samples to extract your voice fingerprint, or clear the field to use manual calibration.',
      );
      return;
    }

    setCompleting(true);
    try {
      // 1. Auto-submit unsubmitted non-empty Track A inputs (resume file, GitHub URL, or Portfolio URL)
      const cleanGithub = githubUrl.trim();
      const cleanPortfolio = portfolioUrl.trim();
      const cleanGoals = networkingGoals.trim();

      const filePending = Boolean(file && currentFileSignature !== indexedFileSignature);
      const githubPending = Boolean(cleanGithub && cleanGithub !== indexedGithubUrl);
      const portfolioPending = Boolean(cleanPortfolio && cleanPortfolio !== indexedPortfolioUrl);

      if (filePending || githubPending || portfolioPending) {
        const kbOk = await runKnowledgeIngest({
          selectedFile: filePending ? file : null,
          github: githubPending ? cleanGithub : '',
          portfolio: portfolioPending ? cleanPortfolio : '',
          goals: cleanGoals,
        });
        if (!kbOk) {
          setCompleteError(
            'Unable to index your Knowledge Base inputs. Review the Track A error above before completing.',
          );
          return;
        }
      }

      // 2. Auto-submit unsubmitted Track B samples (>= 3)
      let freshlyExtractedVoice = false;
      if (hasUnsubmittedSamples && samples.length >= 3) {
        const voiceOk = await runVoiceIngest(platform, samples, voiceSig);
        if (!voiceOk) {
          setCompleteError(
            'Unable to extract your Voice Fingerprint. Review the Track B error above before completing.',
          );
          return;
        }
        freshlyExtractedVoice = true;
      }

      // 3. Complete onboarding with personal details, goals/personas, and manual calibration when applicable
      const payload: OnboardingCompletePayload = {
        fullName: trimmedName,
        headline: headline.trim(),
        company: company.trim(),
        location: location.trim(),
        bio: bio.trim(),
        githubUrl: cleanGithub,
        portfolioUrl: cleanPortfolio,
        networkingGoals: cleanGoals,
        targetPersonas: personaTags,
      };

      const shouldSendManualVoice =
        manualVoiceTouched || (!freshlyExtractedVoice && !extractedVoiceSignature && !voiceResult);

      if (shouldSendManualVoice) {
        payload.voiceCalibration = {
          platform,
          technicalDensity,
          casingStyle: casingStyle.trim() || 'standard',
          bannedPhrases: parseCommaList(bannedPhrasesRaw),
        };
      }

      const res = await fetch('/api/backend/onboarding/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const raw = await res.text();
      if (!res.ok) {
        setCompleteError(extractApiError(raw, res.status, 'Could not complete onboarding'));
        return;
      }

      await refreshProfile();
      router.replace('/profile');
    } catch (err) {
      setCompleteError(
        err instanceof Error ? err.message : 'Unable to complete onboarding. Please retry.',
      );
    } finally {
      setCompleting(false);
    }
  };

  if (status === 'loading') {
    if (profileError) {
      return (
        <section className="band band-canvas">
          <div className="container" style={{ maxWidth: 760 }}>
            <div className="eyebrow">Session Verification</div>
            <h1 className="heading-md" style={{ marginBottom: 16 }}>
              Unable to Verify Onboarding Status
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
              {retryingSession ? 'Retrying…' : 'Retry Verification'}
            </button>
          </div>
        </section>
      );
    }

    return (
      <section className="band band-canvas">
        <div className="container">
          <div className="eyebrow">One-Time Calibration</div>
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

  if (status === 'onboarded') {
    return (
      <section className="band band-canvas">
        <div className="container">
          <div className="eyebrow">Calibration Complete</div>
          <p className="body-xl" style={{ margin: 0 }}>
            Onboarding already complete. Redirecting to your profile…
          </p>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="band-compact band-canvas band-rule-bottom">
        <div className="container">
          <div className="eyebrow">One-Time Calibration · {user?.email || 'New Member'}</div>
          <h1 className="display-md" style={{ marginBottom: 16 }}>
            Curate Your Digital Twin
          </h1>
          <p className="body-xl" style={{ maxWidth: 760, margin: 0 }}>
            Establish who you are, what you know, and how you write. Once completed, your workspace unlocks and you can refine any setting anytime from your profile.
          </p>
        </div>
      </section>

      {/* Section 1 — Personal Details (#FFFFFF band) */}
      <section className="band band-canvas band-rule-bottom">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Section 01 · Identity</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Personal Details
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 16 }}>
                Introduce your current role and context so relevance scoring understands the domains and founders you engage with.
              </p>
              <p className="status-note">
                Only Full Name is required to finish calibration; the remaining fields can be updated later from your profile.
              </p>
            </div>

            <div className="panel-box">
              <div className="two-grid">
                <div>
                  <label htmlFor="dt-ob-fullname">Full Name *</label>
                  <input
                    id="dt-ob-fullname"
                    type="text"
                    maxLength={120}
                    required
                    placeholder="Ada Lovelace"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="dt-ob-headline">Headline / Role</label>
                  <input
                    id="dt-ob-headline"
                    type="text"
                    maxLength={160}
                    placeholder="Staff Distributed Systems Engineer"
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="dt-ob-company">Company</label>
                  <input
                    id="dt-ob-company"
                    type="text"
                    maxLength={120}
                    placeholder="Analytical Engines Ltd."
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="dt-ob-location">Location</label>
                  <input
                    id="dt-ob-location"
                    type="text"
                    maxLength={120}
                    placeholder="San Francisco, CA"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                  />
                </div>
              </div>

              <label htmlFor="dt-ob-bio">Short Bio</label>
              <textarea
                id="dt-ob-bio"
                rows={3}
                maxLength={1000}
                placeholder="Building low-latency retrieval engines, developer tooling, and open-source benchmarks."
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                style={{ marginBottom: 0 }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Section 2 — Track A: Knowledge Base (#DBDED5 band) */}
      <section className="band band-alt band-rule-bottom">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Section 02 · Track A</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Knowledge Base (&ldquo;What You Know&rdquo;)
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 16 }}>
                Upload a resume or link your GitHub and personal site. Sources are chunked and embedded locally so suggested replies cite your authentic projects.
              </p>
              <p className="status-note">
                Click <strong>Build Knowledge RAG</strong> to index immediately, or leave inputs filled and let <strong>Complete Onboarding</strong> index them automatically.
              </p>
              {(profile?.knowledgeSources?.length ?? 0) > 0 && (
                <div className="inline-alert">
                  Indexed archive: <strong>{profile?.knowledgeSources.length}</strong> source(s) ·{' '}
                  <strong>{profile?.knowledgeChunkCount ?? 0}</strong> chunks stored.
                </div>
              )}
            </div>

            <div className="panel-box">
              <form onSubmit={handleBuildKnowledge}>
                <label htmlFor="dt-kb-file">Resume / CV (.pdf, .docx, .md, .txt)</label>
                <input
                  id="dt-kb-file"
                  type="file"
                  accept=".pdf,.docx,.md,.txt"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />

                <div className="two-grid">
                  <div>
                    <label htmlFor="dt-kb-github">GitHub Profile URL</label>
                    <input
                      id="dt-kb-github"
                      type="url"
                      maxLength={300}
                      placeholder="https://github.com/username"
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="dt-kb-portfolio">Portfolio / Blog URL</label>
                    <input
                      id="dt-kb-portfolio"
                      type="url"
                      maxLength={300}
                      placeholder="https://yoursite.dev"
                      value={portfolioUrl}
                      onChange={(e) => setPortfolioUrl(e.target.value)}
                    />
                  </div>
                </div>

                <label htmlFor="dt-kb-goals">Networking Goals</label>
                <textarea
                  id="dt-kb-goals"
                  rows={3}
                  maxLength={1000}
                  placeholder="Meet infra engineers working on retrieval systems and share benchmark notes."
                  value={networkingGoals}
                  onChange={(e) => setNetworkingGoals(e.target.value)}
                />

                <label htmlFor="dt-kb-personas">Target Personas (comma-separated)</label>
                <input
                  id="dt-kb-personas"
                  type="text"
                  placeholder="AI infra engineers, seed founders, open-source maintainers"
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

                <button type="submit" disabled={knowledgeBusy}>
                  {knowledgeBusy ? 'Building Knowledge RAG…' : 'Build Knowledge RAG'}
                </button>
              </form>

              {knowledgeMsg && (
                <div className="inline-alert" role="status">
                  {knowledgeMsg}
                </div>
              )}
              {knowledgeError && (
                <div className="inline-alert" role="alert">
                  {knowledgeError}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 3 — Track B: Voice Fingerprint (#FFFFFF band) */}
      <section className="band band-canvas band-rule-bottom">
        <div className="container">
          <div className="split-grid">
            <div>
              <div className="eyebrow">Section 03 · Track B</div>
              <h2 className="heading-md" style={{ marginBottom: 16 }}>
                Voice Fingerprint (&ldquo;How You Talk&rdquo;)
              </h2>
              <p style={{ color: 'var(--neutral-2)', marginBottom: 16 }}>
                Paste 3 or more real posts or replies separated by blank lines or <code>---</code> to extract your sentence rhythm, casing, and forbidden phrases—or use the manual style calibration fallback.
              </p>

              {voiceResult && (
                <div style={{ marginTop: 20 }}>
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    Active Voice Ruleset
                  </div>
                  <pre className="code-block">{JSON.stringify(voiceResult, null, 2)}</pre>
                </div>
              )}
            </div>

            <div className="panel-box">
              <form onSubmit={handleExtractVoice}>
                <label htmlFor="dt-voice-platform">Target Platform</label>
                <select
                  id="dt-voice-platform"
                  value={platform}
                  onChange={(e) =>
                    setPlatform(e.target.value as 'global' | 'x' | 'linkedin')
                  }
                >
                  <option value="global">Global (All Platforms)</option>
                  <option value="x">X (Twitter)</option>
                  <option value="linkedin">LinkedIn</option>
                </select>

                <label htmlFor="dt-voice-samples">
                  Past Organic Posts (optional — 3+ samples separated by blank lines or ---)
                </label>
                <textarea
                  id="dt-voice-samples"
                  rows={6}
                  value={samplesRaw}
                  onChange={(e) => setSamplesRaw(e.target.value)}
                  placeholder="Paste 3+ real posts or replies you wrote..."
                />

                <button type="submit" disabled={voiceBusy}>
                  {voiceBusy ? 'Extracting Voice…' : 'Extract Voice Fingerprint'}
                </button>
              </form>

              {voiceMsg && (
                <div className="inline-alert" role="status">
                  {voiceMsg}
                </div>
              )}
              {voiceError && (
                <div className="inline-alert" role="alert">
                  {voiceError}
                </div>
              )}

              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  marginTop: 28,
                  paddingTop: 24,
                }}
              >
                <div className="eyebrow" style={{ marginBottom: 12 }}>
                  Manual Style Calibration Fallback
                </div>
                <div className="two-grid">
                  <div>
                    <label htmlFor="dt-voice-density">Technical Density</label>
                    <select
                      id="dt-voice-density"
                      value={technicalDensity}
                      onChange={(e) => {
                        setTechnicalDensity(e.target.value as 'low' | 'medium' | 'high');
                        setManualVoiceTouched(true);
                      }}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="dt-voice-casing">Casing Style</label>
                    <input
                      id="dt-voice-casing"
                      type="text"
                      maxLength={60}
                      placeholder="standard, sentence-case, lowercase"
                      value={casingStyle}
                      onChange={(e) => {
                        setCasingStyle(e.target.value);
                        setManualVoiceTouched(true);
                      }}
                    />
                  </div>
                </div>

                <label htmlFor="dt-voice-banned">Banned Phrases (comma-separated)</label>
                <input
                  id="dt-voice-banned"
                  type="text"
                  placeholder="delve, game-changer, tapestry, testament"
                  value={bannedPhrasesRaw}
                  onChange={(e) => {
                    setBannedPhrasesRaw(e.target.value);
                    setManualVoiceTouched(true);
                  }}
                  style={{ marginBottom: 0 }}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4 — Finalize & Enter Workspace (#DBDED5 band) */}
      <section className="band band-alt">
        <div className="container">
          <div className="panel-box">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 24,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ maxWidth: 680 }}>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  Section 04 · Finalize
                </div>
                <h2 className="heading-md" style={{ marginBottom: 10 }}>
                  Finalize &amp; Enter Your Workspace
                </h2>
                <p className="body-lg" style={{ color: 'var(--neutral-2)', margin: 0 }}>
                  Any pending Track A sources or Track B writing samples above will be submitted automatically before marking your onboarding complete.
                </p>
              </div>

              <button
                type="button"
                disabled={completing || knowledgeBusy || voiceBusy}
                onClick={() => void handleCompleteOnboarding()}
              >
                {completing ? 'Completing Onboarding…' : 'Complete Onboarding'}
              </button>
            </div>

            {completeError && (
              <div className="inline-alert" role="alert">
                {completeError}
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
