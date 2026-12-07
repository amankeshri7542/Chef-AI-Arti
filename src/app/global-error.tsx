'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

// Last-resort error screen (replaces the root layout when it crashes).
// Plain inline styles: globals.css may not have loaded.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="hi">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#FFF8F0',
          color: '#2C1810',
          fontFamily: 'system-ui, sans-serif',
          padding: 24,
          textAlign: 'center',
        }}
      >
        <div style={{ maxWidth: 340 }}>
          <div style={{ fontSize: 44, marginBottom: 12 }} aria-hidden>
            🍲
          </div>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Kuch gadbad ho gayi</h1>
          <p style={{ fontSize: 15, lineHeight: 1.5, margin: '0 0 20px', color: '#6B4A2E' }}>
            Maaf kijiye, yeh page abhi khul nahi paaya. Ek baar dobara try karein.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              minHeight: 48,
              padding: '0 24px',
              borderRadius: 999,
              border: 'none',
              background: '#B34805',
              color: '#fff',
              fontSize: 16,
              fontWeight: 600,
            }}
          >
            Dobara try karein
          </button>
        </div>
      </body>
    </html>
  );
}
