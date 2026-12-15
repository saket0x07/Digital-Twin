import Link from 'next/link';

export default function HomePage() {
  return (
    <section className="card">
      <h1>Your Authentic Digital Twin</h1>
      <p style={{ color: 'var(--muted)' }}>
        Connect your resume, GitHub, and writing samples so the Chrome Extension filters feed noise and drafts high-signal replies in your exact voice.
      </p>
      <div style={{ display: 'flex', gap: 12 }}>
        <Link href="/onboarding">
          <button>Start Onboarding</button>
        </Link>
        <Link href="/dashboard">
          <button className="secondary">Open Dashboard</button>
        </Link>
      </div>
    </section>
  );
}
