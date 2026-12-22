export default function PrivacyPage() {
  return (
    <section className="band band-canvas">
      <div className="container" style={{ maxWidth: 860 }}>
        <div className="panel-box">
          <div className="eyebrow">Legal &amp; Governance</div>
          <h1 className="heading-md" style={{ marginBottom: 8 }}>
            Privacy Policy — Digital Twin
          </h1>
          <p className="status-note" style={{ marginBottom: 32 }}>
            Effective Date: December 2026
          </p>

          <h2 className="heading-sm" style={{ marginBottom: 12 }}>
            1. Data Processed
          </h2>
          <ul style={{ margin: '0 0 28px', paddingLeft: 20, lineHeight: 1.55, color: 'var(--neutral-2)' }}>
            <li style={{ marginBottom: 10 }}>
              <strong style={{ color: 'var(--primary)' }}>Visible Viewport Content</strong>: When you click Scan or browse X / LinkedIn with the overlay active, visible post text, author handles, and active DM turns are sent to your configured Digital Twin backend strictly to score relevance and draft replies.
            </li>
            <li>
              <strong style={{ color: 'var(--primary)' }}>Onboarding Profile</strong>: Resumes, links, and writing samples you explicitly upload on <code>/onboarding</code> are stored in your Supabase account (protected by Row-Level Security) for RAG retrieval and voice matching.
            </li>
          </ul>

          <h2 className="heading-sm" style={{ marginBottom: 12 }}>
            2. What We Never Collect
          </h2>
          <p style={{ margin: '0 0 28px', color: 'var(--neutral-2)' }}>
            Digital Twin never reads passwords, cookies, payment details, or off-platform browsing history, and never sells or shares user data with third parties or advertisers.
          </p>

          <h2 className="heading-sm" style={{ marginBottom: 12 }}>
            3. Data Retention &amp; Deletion
          </h2>
          <p style={{ margin: 0, color: 'var(--neutral-2)' }}>
            You control your knowledge base, voice fingerprint, and activity logs in Supabase and may delete your account data at any time.
          </p>
        </div>
      </div>
    </section>
  );
}
