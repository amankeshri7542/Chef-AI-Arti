'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

// Error boundary for the main app screens: keeps the bottom nav (layout) alive
// and offers a retry instead of a blank page.
export default function MainError({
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
    <div className="flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 text-5xl" aria-hidden>
        🍲
      </div>
      <h1 className="t-display mb-2 text-[24px]">Kuch gadbad ho gayi</h1>
      <p className="mb-8 max-w-xs text-[15px] leading-relaxed" style={{ color: 'var(--muted)' }}>
        Yeh hissa abhi load nahi ho paaya. Internet check karke ek baar dobara try karein.
      </p>
      <button type="button" onClick={reset} className="r-cta max-w-xs">
        Dobara try karein
      </button>
    </div>
  );
}
