'use client';

import { useEffect, useState } from 'react';

interface DemoItem {
  id: string;
  initials: string;
  name: string;
  handle: string;
  time: string;
  verified?: boolean;
  text: string;
  stats: { replies: string; reposts: string; likes: string; views: string };
  kind: 'tech' | 'ad' | 'noise';
  score?: number;
  reply?: string;
}

const DEMO_FEED: DemoItem[] = [
  {
    id: '1',
    initials: 'AF',
    name: 'Arjun',
    handle: '@infra_founder',
    time: '14m',
    verified: true,
    text: 'Our pgvector search p95 spiked 3x past 100k chunks. Anyone running HNSW locally without blowing RAM?',
    stats: { replies: '18', reposts: '7', likes: '94', views: '1.8k' },
    kind: 'tech',
    score: 9,
    reply:
      'Hit the same wall with 768-dim BGE — pre-filtering by user_id before HNSW scan cut our p95 ~60%. Happy to share the index config.',
  },
  {
    id: '2',
    initials: 'EL',
    name: 'entryleveljobs.co',
    handle: 'Ad',
    time: '',
    text: 'Real entry-level jobs for new grads & freshers. Updated daily · Sign up free!',
    stats: { replies: '11', reposts: '127', likes: '2.9k', views: '42k' },
    kind: 'ad',
  },
  {
    id: '3',
    initials: 'MS',
    name: 'Maya',
    handle: '@ml_builder',
    time: '6m',
    verified: true,
    text: 'Switched our Chrome copilot from JSON batches to local Qwen2.5-1.5B SSE streaming. First token feels instant.',
    stats: { replies: '9', reposts: '12', likes: '61', views: '920' },
    kind: 'tech',
    score: 9,
    reply:
      'Streaming plain text into the DOM killed all our JSON truncation bugs on CPU. Running llama-server with cache-reuse=256?',
  },
  {
    id: '4',
    initials: 'DC',
    name: 'Daily Codes',
    handle: '@promo_drop',
    time: '3m',
    text: 'MERRY CHRISTMAS! Giveaway key: FDJN5-VWGNL-AJQYD — RT to win!',
    stats: { replies: '42', reposts: '88', likes: '110', views: '4.1k' },
    kind: 'noise',
  },
  {
    id: '5',
    initials: 'RS',
    name: 'Rohan',
    handle: '@startup_cto',
    time: '22m',
    verified: true,
    text: 'Hiring a Technology Intern (FastAPI, RAG, TypeScript) who ships open-source tools end-to-end.',
    stats: { replies: '24', reposts: '31', likes: '148', views: '2.4k' },
    kind: 'tech',
    score: 8,
    reply:
      'Shipping a FastAPI + pgvector + local BGE Chrome copilot right now. Would love to share the repo and apply!',
  },
];

export function LiveFeedDemo() {
  const [index, setIndex] = useState(0);
  const [typedLen, setTypedLen] = useState(0);
  const [phase, setPhase] = useState<'scanning' | 'streaming' | 'ready' | 'sent' | 'skipped'>('scanning');
  const [stats, setStats] = useState({ sent: 0, skipped: 0 });

  const current = DEMO_FEED[index];
  const nextItem = DEMO_FEED[(index + 1) % DEMO_FEED.length];

  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      setPhase(current.kind === 'tech' ? 'ready' : 'skipped');
      setTypedLen(current.reply?.length ?? 0);
      return;
    }

    setTypedLen(0);
    setPhase('scanning');

    const scanTimer = window.setTimeout(() => {
      if (current.kind !== 'tech') {
        setPhase('skipped');
        setStats((s) => ({ ...s, skipped: s.skipped + 1 }));
        return;
      }
      setPhase('streaming');
    }, 620);

    return () => window.clearTimeout(scanTimer);
  }, [index, current.kind, current.reply]);

  useEffect(() => {
    if (phase !== 'streaming' || !current.reply) return;
    const total = current.reply.length;
    const interval = window.setInterval(() => {
      setTypedLen((prev) => {
        const next = Math.min(total, prev + 3);
        if (next >= total) {
          window.clearInterval(interval);
          setPhase('ready');
        }
        return next;
      });
    }, 30);
    return () => window.clearInterval(interval);
  }, [phase, current.reply]);

  useEffect(() => {
    if (phase === 'ready') {
      const sendTimer = window.setTimeout(() => {
        setPhase('sent');
        setStats((s) => ({ ...s, sent: s.sent + 1 }));
      }, 1100);
      return () => window.clearTimeout(sendTimer);
    }
    if (phase === 'sent' || phase === 'skipped') {
      const delay = phase === 'sent' ? 950 : 1200;
      const advanceTimer = window.setTimeout(() => {
        setIndex((prev) => (prev + 1) % DEMO_FEED.length);
      }, delay);
      return () => window.clearTimeout(advanceTimer);
    }
  }, [phase]);

  const streamedText = current.reply ? current.reply.slice(0, typedLen) : '';
  const hudStatus =
    phase === 'skipped'
      ? `Skipped ${current.kind === 'ad' ? 'Ad' : 'Non-Tech'}`
      : phase === 'sent'
        ? `Sent to ${current.handle}`
        : `Drafting ${current.handle}`;

  return (
    <div className="xsim lp-anim-enter lp-delay-3" aria-label="Interactive X UI and Digital Twin extension demo">
      {/* Mini X Feed Header */}
      <div className="xsim-topbar">
        <div className="xsim-tabs">
          <span className="xsim-logo" aria-hidden="true">𝕏</span>
          <span className="xsim-tab xsim-tab--active">For you</span>
          <span className="xsim-tab">Following</span>
        </div>
        <span className="xsim-counter">
          {stats.sent} sent · {stats.skipped} skipped
        </span>
      </div>

      {/* Side-by-side: X Tweet Column + Docked Extension Overlay Card */}
      <div key={current.id} className="xsim-stage lp-demo-card-enter">
        <div className="xsim-feed-col">
          <article className={`xsim-tweet ${phase === 'streaming' || phase === 'ready' ? 'xsim-tweet--active' : ''}`}>
            <div className="xsim-avatar" aria-hidden="true">{current.initials}</div>
            <div className="xsim-tweet-body">
              <div className="xsim-author-row">
                <strong className="xsim-name">{current.name}</strong>
                {current.verified && <span className="xsim-verified" aria-hidden="true">✓</span>}
                <span className="xsim-handle">
                  {current.kind === 'ad' ? 'Ad · Promoted' : `${current.handle}${current.time ? ` · ${current.time}` : ''}`}
                </span>
              </div>
              <p className="xsim-text">{current.text}</p>
              <div className="xsim-actions" aria-hidden="true">
                <span>💬 {current.stats.replies}</span>
                <span>↻ {current.stats.reposts}</span>
                <span className={phase === 'sent' ? 'xsim-liked' : ''}>
                  {phase === 'sent' ? '♥' : '♡'} {current.stats.likes}
                </span>
                <span>◔ {current.stats.views}</span>
              </div>
            </div>
          </article>

          <article className="xsim-tweet xsim-tweet--peek" aria-hidden="true">
            <div className="xsim-avatar xsim-avatar--dim">{nextItem.initials}</div>
            <div className="xsim-tweet-body">
              <div className="xsim-author-row">
                <strong className="xsim-name">{nextItem.name}</strong>
                <span className="xsim-handle">{nextItem.handle}</span>
              </div>
              <p className="xsim-text xsim-text--clamp">{nextItem.text}</p>
            </div>
          </article>
        </div>

        {/* Right-of-Tweet Extension Overlay Card */}
        <div className="xsim-ext-col">
          {phase === 'skipped' ? (
            <div className="xsim-ext-card xsim-ext-card--skip">
              <span className="xsim-ext-badge xsim-ext-badge--dim">
                {current.kind === 'ad' ? 'SKIPPED · AD' : 'SKIPPED · NON-TECH'}
              </span>
              <p className="xsim-ext-skip-note">
                {current.kind === 'ad'
                  ? 'Promoted post blocked before drafting.'
                  : 'Filtered out — tech & builder posts only.'}
              </p>
              <span className="xsim-ext-foot-note">0 credits · Auto-skipped</span>
            </div>
          ) : (
            <div className={`xsim-ext-card ${phase === 'sent' ? 'xsim-ext-card--sent' : ''}`}>
              <div className="xsim-ext-arrow" aria-hidden="true" />
              <div className="xsim-ext-head">
                <span className="xsim-ext-badge">
                  {phase === 'streaming' && <span className="lp-live-dot" aria-hidden="true" />}
                  {phase === 'scanning'
                    ? 'SCAN'
                    : phase === 'streaming'
                      ? 'STREAMING'
                      : phase === 'sent'
                        ? 'POSTED ✓'
                        : `${current.score ?? 9}/10`}
                </span>
                <span className="xsim-ext-handle">{current.handle}</span>
              </div>

              <div className="xsim-ext-body">
                {phase === 'scanning' ? (
                  <span className="xsim-ext-skip-note">Matching CV + voice…</span>
                ) : (
                  <>
                    {streamedText}
                    {phase === 'streaming' && <span className="lp-cursor" aria-hidden="true" />}
                  </>
                )}
              </div>

              <div className="xsim-ext-foot">
                <span className="xsim-ext-foot-note">{streamedText.length}/200</span>
                <span
                  className={`xsim-send-btn ${
                    phase === 'ready' || phase === 'sent' ? 'xsim-send-btn--active' : ''
                  }`}
                >
                  {phase === 'sent' ? 'Sent + Liked' : phase === 'ready' ? 'Send' : 'Live…'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mini Floating Draggable HUD Preview */}
      <div className="xsim-hud" aria-hidden="true">
        <span className="xsim-hud-grip">⋮⋮</span>
        <span className={`xsim-hud-dot ${phase === 'streaming' ? 'xsim-hud-dot--live' : ''}`} />
        <span className="xsim-hud-label">{hudStatus}</span>
        <span className="xsim-hud-btn xsim-hud-btn--primary">SCAN</span>
        <span className="xsim-hud-btn">HIDE</span>
        <span className="xsim-hud-btn">⚙</span>
      </div>
    </div>
  );
}
