import type { ReactNode } from 'react';
import { AuthProvider } from '@/lib/auth-context';
import { SiteChrome } from '@/components/SiteChrome';
import './globals.css';

export const metadata = {
  title: 'Digital Twin — Editorial AI Networking Copilot',
  description: 'Personal RAG, Voice Fingerprint, and Activity Audit Dashboard',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <SiteChrome>{children}</SiteChrome>
        </AuthProvider>
      </body>
    </html>
  );
}
