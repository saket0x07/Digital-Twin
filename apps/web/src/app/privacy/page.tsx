export default function PrivacyPage() {
  return (
    <article className="card">
      <h1>Privacy Policy — Digital Twin</h1>
      <p style={{ color: 'var(--muted)' }}>
        Effective Date: December 2026
      </p>
      <h3>1. Data Processed</h3>
      <ul>
        <li>
          <strong>Visible Viewport Content</strong>: When you click Scan Feed or browse X / LinkedIn with the extension active, visible post text, author handles, and active DM turns are sent to your configured Digital Twin backend strictly to score relevance and draft replies.
        </li>
        <li>
          <strong>Onboarding Profile</strong>: Resumes, links, and writing samples you explicitly upload on <code>/onboarding</code> are stored in your Supabase account (protected by Row-Level Security) for RAG retrieval and voice matching.
        </li>
      </ul>
      <h3>2. What We Never Collect</h3>
      <p>
        Digital Twin never reads passwords, cookies, payment details, or off-platform browsing history, and never sells or shares user data with third parties or advertisers.
      </p>
      <h3>3. Data Retention &amp; Deletion</h3>
      <p>
        You control your knowledge base, voice fingerprint, and activity logs in Supabase and may delete your account data at any time.
      </p>
    </article>
  );
}

