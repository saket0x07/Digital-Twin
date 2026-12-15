'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { VoiceFingerprint } from '@digital-twin/shared';
import { getSupabaseClient } from '@/lib/supabase';

export default function OnboardingPage() {
  const [file, setFile] = useState<File | null>(null);
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [goals, setGoals] = useState('');
  const [knowledgeMsg, setKnowledgeMsg] = useState('');

  const [platform, setPlatform] = useState<'global' | 'x' | 'linkedin'>('global');
  const [samplesRaw, setSamplesRaw] = useState('');
  const [voiceResult, setVoiceResult] = useState<VoiceFingerprint | null>(null);
  const [voiceMsg, setVoiceMsg] = useState('');

  const getToken = async () => {
    const sb = getSupabaseClient();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    return data.session?.access_token ?? '';
  };

  const submitKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    setKnowledgeMsg('Indexing...');
    const form = new FormData();
    if (file) form.append('file', file);
    if (githubUrl) form.append('github_url', githubUrl);
    if (portfolioUrl) form.append('portfolio_url', portfolioUrl);
    if (goals) form.append('networking_goals', goals);

    try {
      const token = await getToken();
      const res = await fetch('/api/backend/ingest/knowledge', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const raw = await res.text();
      let body: Record<string, unknown> = {};
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        body = { detail: raw.slice(0, 200) };
      }
      setKnowledgeMsg(
        res.ok
          ? `Indexed ${body.sourcesIngested} source(s) into ${body.chunksStored} RAG chunks.`
          : String(body.detail || `Request failed (${res.status})`),
      );
    } catch (err) {
      setKnowledgeMsg(
        `Backend unreachable (${err instanceof Error ? err.message : 'network error'}). Make sure FastAPI is running on port 8000.`,
      );
    }
  };

  const submitVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const samples = samplesRaw
      .split(/\n---\n|\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (samples.length < 3) {
      setVoiceMsg('Paste at least 3 writing samples separated by blank lines or ---');
      return;
    }
    setVoiceMsg('Extracting Voice Fingerprint...');
    try {
      const token = await getToken();
      const res = await fetch('/api/backend/ingest/voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ platform, samples }),
      });
      const raw = await res.text();
      let body: Record<string, unknown> = {};
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        body = { detail: raw.slice(0, 200) };
      }
      if (!res.ok) {
        setVoiceMsg(String(body.detail || `Voice extraction failed (${res.status})`));
        return;
      }
      setVoiceResult(body as unknown as VoiceFingerprint);
      setVoiceMsg('Voice Fingerprint saved.');
    } catch (err) {
      setVoiceMsg(
        `Backend unreachable (${err instanceof Error ? err.message : 'network error'}). Make sure FastAPI is running on port 8000.`,
      );
    }
  };

  return (
    <div>
      <section className="card">
        <h2>Track A — Knowledge Base (&ldquo;What You Know&rdquo;)</h2>
        <form onSubmit={submitKnowledge}>
          <label>Resume / CV (PDF, DOCX, or MD)</label>
          <input
            type="file"
            accept=".pdf,.docx,.md,.txt"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <label>GitHub Profile URL</label>
          <input
            placeholder="https://github.com/username"
            value={githubUrl}
            onChange={(e) => setGithubUrl(e.target.value)}
          />
          <label>Portfolio / Blog URL</label>
          <input
            placeholder="https://yoursite.dev"
            value={portfolioUrl}
            onChange={(e) => setPortfolioUrl(e.target.value)}
          />
          <label>Networking Goals &amp; Target Personas</label>
          <textarea
            rows={2}
            placeholder="AI infra engineers, seed founders, open-source maintainers"
            value={goals}
            onChange={(e) => setGoals(e.target.value)}
          />
          <button type="submit">Build Knowledge RAG</button>
        </form>
        {knowledgeMsg && <p style={{ color: 'var(--muted)' }}>{knowledgeMsg}</p>}
      </section>

      <section className="card">
        <h2>Track B — Voice Fingerprint (&ldquo;How You Talk&rdquo;)</h2>
        <form onSubmit={submitVoice}>
          <label>Target Platform</label>
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as 'global' | 'x' | 'linkedin')}
          >
            <option value="global">Global</option>
            <option value="x">X (Twitter)</option>
            <option value="linkedin">LinkedIn</option>
          </select>
          <label>10–20 Past Organic Posts (separated by blank lines or ---)</label>
          <textarea
            rows={6}
            value={samplesRaw}
            onChange={(e) => setSamplesRaw(e.target.value)}
            placeholder="Paste 10-20 real posts or comments you wrote..."
          />
          <button type="submit">Extract Voice Fingerprint</button>
        </form>
        {voiceMsg && <p style={{ color: 'var(--muted)' }}>{voiceMsg}</p>}
        {voiceResult && (
          <pre style={{ fontSize: 12, overflowX: 'auto' }}>
            {JSON.stringify(voiceResult, null, 2)}
          </pre>
        )}
      </section>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Link href="/dashboard">
          <button className="secondary">Skip Plan &amp; Open Dashboard →</button>
        </Link>
      </div>
    </div>
  );
}
