'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';

export default function HomePage() {
  const { status } = useAuth();
  const stageRef = useRef<HTMLDivElement>(null);
  const isGuest = status === 'loading' || status === 'unauthenticated';
  const isOnboardingRequired = status === 'onboarding_required';

  useEffect(() => {
    const root = stageRef.current;
    if (!root) return;
    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (!('IntersectionObserver' in window)) {
      targets.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    );
    targets.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const handleWindowMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    e.currentTarget.style.setProperty('--mx', `${x.toFixed(1)}%`);
    e.currentTarget.style.setProperty('--my', `${y.toFixed(1)}%`);
  };

  const renderPrimaryActions = () => {
    if (isGuest) {
      return (
        <>
          <Link href="/signup" className="lp-btn-glass-primary">
            Sign Up Free
          </Link>
          <Link href="/login" className="lp-btn-glass-outline">
            Login
          </Link>
        </>
      );
    }
    if (isOnboardingRequired) {
      return (
        <>
          <Link href="/onboarding" className="lp-btn-glass-primary">
            Complete Onboarding
          </Link>
          <Link href="/dashboard" className="lp-btn-glass-outline">
            Open Dashboard
          </Link>
        </>
      );
    }
    return (
      <>
        <Link href="/dashboard" className="lp-btn-glass-primary">
          Open Dashboard
        </Link>
        <Link href="/profile" className="lp-btn-glass-outline">
          Manage Profile
        </Link>
      </>
    );
  };

  return (
    <div ref={stageRef} className="lp-stage">
      {/* Sculpted monochrome chrome spheres & frosted lighting behind glass panels */}
      <div className="lp-orb lp-orb--glow-left" aria-hidden="true" />
      <div className="lp-orb lp-orb--chrome-lg" aria-hidden="true" />
      <div className="lp-orb lp-orb--chrome-sm" aria-hidden="true" />
      <div className="lp-orb lp-orb--ring" aria-hidden="true" />
      <div className="lp-orb lp-orb--mid" aria-hidden="true" />
      <div className="lp-orb lp-orb--lower" aria-hidden="true" />

      {/* Section 1: Frosted Glass Window Hero */}
      <section className="lp-section" style={{ paddingTop: 40 }}>
        <div className="container">
          <div
            className="lp-glass-window lp-glass-window--interactive"
            onMouseMove={handleWindowMouseMove}
          >
            <div className="lp-window-bar">
              <div className="lp-dots" aria-hidden="true">
                <span className="lp-dot lp-dot--r" />
                <span className="lp-dot lp-dot--y" />
                <span className="lp-dot lp-dot--g" />
              </div>
              <span className="lp-body" style={{ fontSize: 12, letterSpacing: '0.6px', color: '#9ca3af' }}>
                digitaltwin.app — Live X &amp; LinkedIn Copilot
              </span>
              <span className="lp-pill-tag">v0.1 · Local RAG</span>
            </div>

            <div className="lp-window-body">
              <div className="lp-hero-grid">
                <div>
                  <div className="lp-eyebrow lp-anim-enter lp-delay-1">
                    <span className="lp-pill-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="lp-live-dot" aria-hidden="true" />
                      Growth Engine
                    </span>
                    <span>More Active · More Comments · More Profile Views</span>
                  </div>
                  <h1 className="lp-h1 lp-anim-enter lp-delay-2">
                    Turn Silent Scrolling Into Compounding Profile Growth.
                  </h1>
                  <p className="lp-lead lp-anim-enter lp-delay-3">
                    Posting once a week rarely gets noticed. Leaving thoughtful, technically grounded replies on the right conversations every day puts your profile directly in front of founders, engineers, and peers—without spending two hours stuck in blank reply boxes.
                  </p>

                  <div className="cta-row lp-anim-enter lp-delay-4">{renderPrimaryActions()}</div>

                  <div className="lp-chip-row lp-anim-enter lp-delay-5">
                    <span className="lp-chip">Right-of-Tweet Glass Overlay</span>
                    <span className="lp-chip">768-Dim Local BGE RAG</span>
                    <span className="lp-chip">Anti-Echo Voice Match</span>
                    <span className="lp-chip">Full Profile Audit Trail</span>
                  </div>
                </div>

                {/* Live Before -> Right-of-Tweet Frosted Mockup */}
                <div className="lp-mock-feed lp-anim-enter lp-delay-3" aria-label="Live overlay reply preview">
                  <div className="lp-mock-tweet">
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <strong style={{ color: '#f5f5f5', fontSize: 13 }}>@infra_founder · X Thread</strong>
                      <span style={{ fontSize: 11, color: '#9e9e9e' }}>1.8k views · 14m ago</span>
                    </div>
                    <p className="lp-body" style={{ color: '#d4d8e0' }}>
                      &ldquo;Our pgvector semantic search p95 spiked 3x once users passed 100k chunks. Anyone running HNSW locally without blowing RAM?&rdquo;
                    </p>
                  </div>

                  <div className="lp-mock-overlay">
                    <div className="lp-scan-track" aria-hidden="true">
                      <div className="lp-scan-bar" />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="lp-pill-tag" style={{ background: '#ffffff', color: '#090a0d', borderColor: '#ffffff', fontWeight: 700 }}>
                          9/10 Signal
                        </span>
                        <span style={{ fontFamily: 'var(--font-serif)', fontSize: 15, color: '#ffffff' }}>
                          Digital Twin Draft
                        </span>
                      </div>
                      <span style={{ fontSize: 11, color: '#c7ccd6' }}>Grounded in CV + GitHub</span>
                    </div>
                    <p className="lp-body" style={{ color: '#f5f5f5', marginBottom: 14 }}>
                      &ldquo;Hit the exact same wall with 768-dim BGE vectors—pre-filtering by user_id before HNSW scan and batching ONNX inference cut our p95 by ~60%. Happy to share our migration index config.&rdquo;
                      <span className="lp-cursor" aria-hidden="true" />
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 11, color: '#a8aeb9' }}>189 / 200 chars · Zero AI clichés</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <span className="lp-chip">↻ Regenerate</span>
                        <span className="lp-chip" style={{ background: '#ffffff', color: '#090a0d', fontWeight: 600 }}>
                          Post ↵
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: The Real Bottleneck vs. How Digital Twin Fixes It */}
      <section className="lp-section">
        <div className="container">
          <div style={{ maxWidth: 740, marginBottom: 32 }}>
            <div className="lp-eyebrow">Why Growth Stalls · Bottleneck Analysis</div>
            <h2 className="lp-h2">
              The networking bottleneck isn&apos;t your skill—it&apos;s reply friction.
            </h2>
            <p className="lp-body" style={{ fontSize: 15 }}>
              Most builders already have strong projects and sharp opinions, yet stay invisible on X and LinkedIn because turning a feed scroll into authentic conversation breaks under daily time pressure.
            </p>
          </div>

          <div className="lp-two-col">
            <div className="lp-glass-card lp-glass-card--subtle lp-stagger-1" data-reveal>
              <div className="lp-eyebrow" style={{ color: '#a8aeb9' }}>The Problem Today</div>
              <h3 className="lp-h3">3 Bottlenecks Killing Your Reach</h3>
              <ul className="lp-list" style={{ marginTop: 18 }}>
                <li className="lp-list-item">
                  <div className="lp-list-title">01 · Context-Switch Tax (~15 Min Per Good Reply)</div>
                  <p className="lp-body">
                    Reading a thread, recalling a relevant metric from your repo, and drafting a non-generic response takes minutes per post—so you close the tab after commenting zero times.
                  </p>
                </li>
                <li className="lp-list-item">
                  <div className="lp-list-title">02 · Timeline Noise Hides High-Value Threads</div>
                  <p className="lp-body">
                    80% of your feed consists of memes, promos, and recycled engagement bait, burying the handful of founders and peers actively looking for technical insight.
                  </p>
                </li>
                <li className="lp-list-item">
                  <div className="lp-list-title">03 · Generic AI Wrappers Ruin Credibility</div>
                  <p className="lp-body">
                    Stock bots emit hollow fluff (&ldquo;Great insight! Let&apos;s delve into this game-changer!&rdquo;) or echo the author&apos;s tweet back—getting ignored or muted instead of clicked.
                  </p>
                </li>
              </ul>
            </div>

            <div className="lp-glass-card lp-stagger-2" data-reveal>
              <div className="lp-eyebrow" style={{ color: '#e5e7eb' }}>How Digital Twin Solves It</div>
              <h3 className="lp-h3">Engineered for High-Signal Velocity</h3>
              <ul className="lp-list" style={{ marginTop: 18 }}>
                <li className="lp-list-item">
                  <div className="lp-list-title">01 · Draggable Right-of-Tweet Overlay (&lt;3s Per Post)</div>
                  <p className="lp-body">
                    As you scroll X or LinkedIn, Digital Twin extracts full thread + quote-tweet context and docks a tailored, editable comment card right beside each post—ready to inject or post in 1 click.
                  </p>
                </li>
                <li className="lp-list-item">
                  <div className="lp-list-title">02 · Personal 768-Dim BGE RAG Grounding</div>
                  <p className="lp-body">
                    Matches every thread against your actual resume, GitHub repos, and portfolio markdown via Supabase pgvector so your replies bring real technical substance.
                  </p>
                </li>
                <li className="lp-list-item">
                  <div className="lp-list-title">03 · Voice Fingerprint + Anti-Echo Guard</div>
                  <p className="lp-body">
                    Enforces your natural lowercase/punctuation habits, bans corporate AI clichés, and blocks verbatim tweet echoing so every comment reads authentically human.
                  </p>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: How Consistency Compounds Growth */}
      <section className="lp-section">
        <div className="container">
          <div style={{ maxWidth: 740, marginBottom: 32 }}>
            <div className="lp-eyebrow">The Growth Flywheel</div>
            <h2 className="lp-h2">
              More Active = More Comments = More Profile Views.
            </h2>
            <p className="lp-body" style={{ fontSize: 15 }}>
              Social algorithms reward consistent, conversational replies over isolated broadcasts. Leaving 10–15 substantive comments every day creates a predictable inbound loop:
            </p>
          </div>

          <div className="lp-flywheel-bar" data-reveal>
            <span className="lp-flywheel-pill">1. More Active</span>
            <span className="lp-flywheel-arrow" aria-hidden="true">→</span>
            <span className="lp-flywheel-pill">2. More Comments</span>
            <span className="lp-flywheel-arrow" aria-hidden="true">→</span>
            <span className="lp-flywheel-pill">3. More Profile Views</span>
            <span className="lp-flywheel-arrow" aria-hidden="true">→</span>
            <span className="lp-flywheel-pill">4. Inbound DMs</span>
          </div>

          <div className="lp-four-col">
            <article className="lp-glass-card lp-stagger-1" data-reveal>
              <div className="lp-step-num">01</div>
              <h3 className="lp-h3">10–15× Higher Activity</h3>
              <p className="lp-body">
                Eliminating blank-page friction lets you show up daily across relevant engineering, startup, and creator threads in under 10 minutes.
              </p>
            </article>

            <article className="lp-glass-card lp-stagger-2" data-reveal>
              <div className="lp-step-num">02</div>
              <h3 className="lp-h3">Top-of-Thread Placement</h3>
              <p className="lp-body">
                Specific, project-backed comments win author likes and replies, pinning your name directly under posts already drawing thousands of impressions.
              </p>
            </article>

            <article className="lp-glass-card lp-stagger-3" data-reveal>
              <div className="lp-step-num">03</div>
              <h3 className="lp-h3">Curiosity Profile Clicks</h3>
              <p className="lp-body">
                When readers see a crisp insight referencing real shipped benchmarks, they click your handle to inspect your bio, pinned project, and links.
              </p>
            </article>

            <article className="lp-glass-card lp-stagger-4" data-reveal>
              <div className="lp-step-num">04</div>
              <h3 className="lp-h3">Inbound Followers &amp; DMs</h3>
              <p className="lp-body">
                Higher profile views turn passive impressions into organic followers, hiring outreach, and high-signal DM conversations—all tracked in your archive.
              </p>
            </article>
          </div>

          <div className="lp-metric-strip" data-reveal>
            <div className="lp-metric-box">
              <div className="lp-metric-num">1–10</div>
              <p className="lp-body">Automated relevance triage filters feed clutter against your stated goals.</p>
            </div>
            <div className="lp-metric-box">
              <div className="lp-metric-num">768-dim</div>
              <p className="lp-body">Local FastEmbed BAAI/bge-base-en-v1.5 embeddings ground every reply in your work.</p>
            </div>
            <div className="lp-metric-box">
              <div className="lp-metric-num">1-Click</div>
              <p className="lp-body">In-DOM reply composer + auto-like without opening noisy extra browser tabs.</p>
            </div>
            <div className="lp-metric-box">
              <div className="lp-metric-num">100%</div>
              <p className="lp-body">Every generated, edited, skipped, or posted suggestion logged to your Profile.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: How Everything Works Together */}
      <section className="lp-section">
        <div className="container">
          <div style={{ maxWidth: 700, marginBottom: 32 }}>
            <div className="lp-eyebrow">System Architecture · Three Pillars</div>
            <h2 className="lp-h2">
              Calibrate once. Stay sharp from your Profile anytime.
            </h2>
          </div>

          <div className="lp-three-col">
            <div className="lp-glass-card lp-stagger-1" data-reveal>
              <div className="lp-eyebrow">Step 01 · One-Time Setup</div>
              <h3 className="lp-h3">Knowledge &amp; Goals RAG</h3>
              <p className="lp-body">
                Upload your resume (PDF/DOCX/MD), link GitHub and your portfolio, and state who you want to meet. Your vector store stays isolated under Supabase Row-Level Security.
              </p>
            </div>

            <div className="lp-glass-card lp-stagger-2" data-reveal>
              <div className="lp-eyebrow">Step 02 · Style Match</div>
              <h3 className="lp-h3">Voice Fingerprint</h3>
              <p className="lp-body">
                Paste 10–20 real posts to extract sentence length, technical density, casing, and forbidden words—and refine those rules anytime directly inside your Profile section.
              </p>
            </div>

            <div className="lp-glass-card lp-stagger-3" data-reveal>
              <div className="lp-eyebrow">Step 03 · Daily Copilot</div>
              <h3 className="lp-h3">Overlay + Safeguarded Audit</h3>
              <p className="lp-body">
                Drag the floating HUD anywhere on screen, review drafts right beside each tweet, tweak or post in one click (or enable ≥9/10 Guarded Autopilot), and review 1-click rates in your Dashboard.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Closing Glassmorphic CTA */}
      <section className="lp-section" style={{ paddingBottom: 88 }}>
        <div className="container">
          <div
            className="lp-glass-window lp-glass-window--interactive"
            data-reveal
            onMouseMove={handleWindowMouseMove}
          >
            <div className="lp-window-body">
              <div className="lp-hero-grid">
                <div>
                  <div className="lp-eyebrow">Ready to Compound Your Presence</div>
                  <h2 className="lp-h2" style={{ marginBottom: 12 }}>
                    Turn daily timeline noise into inbound profile momentum.
                  </h2>
                  <p className="lp-body" style={{ fontSize: 15 }}>
                    {isGuest
                      ? 'Create an account or sign in to complete your one-time calibration and sync the hoverable extension.'
                      : isOnboardingRequired
                        ? 'Your account is ready—complete your one-time onboarding to activate personalized RAG and voice drafting.'
                        : 'Your Digital Twin is live. Open your dashboard archive or update your profile calibration anytime.'}
                  </p>
                </div>
                <div className="cta-row" style={{ justifyContent: 'flex-start' }}>
                  {renderPrimaryActions()}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
