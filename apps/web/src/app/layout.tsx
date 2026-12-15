import type { ReactNode } from 'react';
import Link from 'next/link';
import './globals.css';

export const metadata = {
  title: 'Digital Twin — AI Social Networking Copilot',
  description: 'Personal RAG, Voice Fingerprint, and Activity Audit Dashboard',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="container">
          <nav className="nav">
            <strong>Digital Twin</strong>
            <div className="nav-links">
              <Link href="/onboarding">Onboarding</Link>
              <Link href="/dashboard">Dashboard</Link>
              <Link href="/login">Auth / Extension Sync</Link>
            </div>
          </nav>
          {children}
        </div>
      </body>
    </html>
  );
}
